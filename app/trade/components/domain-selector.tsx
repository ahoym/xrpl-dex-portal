"use client";

import { useState, useRef, useEffect } from "react";
import { DOMAIN_ID_REGEX } from "@/lib/xrpl/constants";
import { useAccountDomains } from "@/lib/hooks/use-account-domains";
import type { PersistedState } from "@/lib/types";
import { inputClass, labelClass, errorTextClass } from "@/lib/ui/ui";

interface DomainSelectorProps {
  domainID: string | null;
  onDomainChange: (id: string) => void;
  onClear: () => void;
  enabled: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  expanded: boolean;
  onToggleExpanded: (expanded: boolean) => void;
  isActive: boolean;
  address: string | undefined;
  network: PersistedState["network"];
}

export function DomainSelector({
  domainID,
  onDomainChange,
  onClear,
  enabled,
  onToggleEnabled,
  expanded,
  onToggleExpanded,
  isActive,
  address,
  network,
}: DomainSelectorProps) {
  const [inputValue, setInputValue] = useState(domainID ?? "");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [prevDomainID, setPrevDomainID] = useState(domainID);
  const [showCustom, setShowCustom] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const { domains, loading: domainsLoading } = useAccountDomains(
    expanded ? address : undefined,
    network,
    0,
  );

  // Sync input value when domainID changes externally (e.g. cleared)
  if (prevDomainID !== domainID) {
    setPrevDomainID(domainID);
    setInputValue(domainID ?? "");
    setValidationError(null);
  }

  // Close panel on outside click
  useEffect(() => {
    if (!expanded) return;
    function handleClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onToggleExpanded(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [expanded, onToggleExpanded]);

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value.toUpperCase();
    setInputValue(val);
    if (val.length > 0 && !DOMAIN_ID_REGEX.test(val)) {
      setValidationError("Must be exactly 64 uppercase hex characters (0-9, A-F)");
    } else {
      setValidationError(null);
    }
  }

  function handleApply() {
    if (!DOMAIN_ID_REGEX.test(inputValue)) {
      setValidationError("Must be exactly 64 uppercase hex characters (0-9, A-F)");
      return;
    }
    setValidationError(null);
    onDomainChange(inputValue);
    onToggleExpanded(false);
  }

  function handleSelectDomain(id: string) {
    onDomainChange(id);
    onToggleExpanded(false);
  }

  function handleClear() {
    setInputValue("");
    setValidationError(null);
    onClear();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      handleApply();
    }
  }

  const hasDomains = domains.length > 0;

  return (
    <div ref={panelRef} className="relative">
      {/* Compact trigger button */}
      <button
        type="button"
        onClick={() => onToggleExpanded(!expanded)}
        className="flex items-center gap-2 border border-zinc-200/80 bg-white px-3 py-1.5 text-sm shadow-sm hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/80 dark:hover:bg-zinc-800/80"
      >
        <span className="font-semibold text-zinc-700 dark:text-zinc-300">Domain</span>
        {domainID && (
          <>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                isActive
                  ? "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300"
                  : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
              }`}
            >
              {isActive ? "Active" : "Disabled"}
            </span>
            <span
              className={`font-mono text-[10px] ${
                isActive ? "text-zinc-600 dark:text-zinc-300" : "text-zinc-400 dark:text-zinc-500"
              }`}
            >
              {domainID}
            </span>
          </>
        )}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 16 16"
          fill="currentColor"
          className={`h-3 w-3 text-zinc-400 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
        >
          <path
            fillRule="evenodd"
            d="M4.22 6.22a.75.75 0 0 1 1.06 0L8 8.94l2.72-2.72a.75.75 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L4.22 7.28a.75.75 0 0 1 0-1.06Z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {/* Dropdown panel */}
      {expanded && (
        <div className="absolute right-0 top-full z-50 mt-1 w-[28rem] border border-zinc-200/80 bg-white p-4 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
          {/* Your Domains section */}
          {address && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
                Your Domains
              </p>
              {domainsLoading ? (
                <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">Loading...</p>
              ) : hasDomains ? (
                <div className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto">
                  {domains.map((d) => {
                    const isSelected = domainID === d.domainID;
                    return (
                      <button
                        key={d.domainID}
                        type="button"
                        onClick={() => handleSelectDomain(d.domainID)}
                        className={`flex items-center gap-2 px-2 py-1.5 text-left text-xs ${
                          isSelected
                            ? "bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300"
                            : "text-zinc-600 hover:bg-zinc-50 dark:text-zinc-400 dark:hover:bg-zinc-800/60"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate font-mono">{d.domainID}</span>
                        {d.acceptedCredentials.length > 0 && (
                          <span className="shrink-0 text-[10px] text-zinc-400 dark:text-zinc-500">
                            {d.acceptedCredentials.map((c) => c.credentialType).join(", ")}
                          </span>
                        )}
                        {isSelected && (
                          <span className="shrink-0 text-[10px] font-bold text-purple-600 dark:text-purple-400">
                            &#10003;
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">
                  No domains found. Create one on the{" "}
                  <a
                    href="/compliance"
                    className="text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300"
                  >
                    Compliance
                  </a>{" "}
                  page.
                </p>
              )}
            </div>
          )}

          {/* Custom domain ID input */}
          <div className={address ? "mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800" : ""}>
            {address ? (
              <button
                type="button"
                onClick={() => setShowCustom(!showCustom)}
                className="text-xs font-semibold text-zinc-500 hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-zinc-300"
              >
                {showCustom ? "Hide custom input" : "+ Enter domain ID manually"}
              </button>
            ) : null}

            {(showCustom || !address) && (
              <div className={address ? "mt-2" : ""}>
                <label className={labelClass}>Domain ID (64-char hex)</label>
                <input
                  type="text"
                  value={inputValue}
                  onChange={handleInputChange}
                  onKeyDown={handleKeyDown}
                  placeholder="0000000000000000000000000000000000000000000000000000000000000001"
                  maxLength={64}
                  className={inputClass}
                  spellCheck={false}
                  autoCapitalize="characters"
                />
                {validationError && <p className={`mt-1 ${errorTextClass}`}>{validationError}</p>}
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={handleApply}
                    disabled={inputValue.length === 0 || validationError !== null}
                    className="border border-purple-300 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-700 hover:bg-purple-100 disabled:opacity-50 dark:border-purple-700 dark:bg-purple-900/20 dark:text-purple-300 dark:hover:bg-purple-900/40"
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Active domain info + controls */}
          {domainID && (
            <>
              <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <p className="break-all text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                  Selected: {domainID}
                </p>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onToggleEnabled(!enabled)}
                  className={`border px-3 py-1.5 text-xs font-semibold ${
                    enabled
                      ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-300 dark:hover:bg-amber-900/40"
                      : "border-green-300 bg-green-50 text-green-700 hover:bg-green-100 dark:border-green-700 dark:bg-green-900/20 dark:text-green-300 dark:hover:bg-green-900/40"
                  }`}
                >
                  {enabled ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  className="border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700"
                >
                  Clear
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
