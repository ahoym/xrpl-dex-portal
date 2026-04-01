import { NextRequest } from "next/server";
import type { PermissionedDomainSet, AuthorizeCredential } from "xrpl";
import { getClient } from "@/lib/xrpl/client";
import { resolveNetwork } from "@/lib/xrpl/networks";
import { encodeCredentialType } from "@/lib/xrpl/credentials";
import {
  MIN_DOMAIN_CREDENTIALS,
  MAX_DOMAIN_CREDENTIALS,
  DOMAIN_ID_REGEX,
} from "@/lib/xrpl/constants";
import {
  validateRequired,
  validateAddress,
  validateCredentialType,
  requireWallet,
  txFailureResponse,
  extractCreatedLedgerIndex,
  apiErrorResponse,
} from "@/lib/api";
import type { SetDomainRequest } from "@/lib/xrpl/types";

export async function POST(request: NextRequest) {
  try {
    const body: SetDomainRequest = await request.json();

    const invalid = validateRequired(body as unknown as Record<string, unknown>, ["seed"]);
    if (invalid) return invalid;

    // Validate acceptedCredentials array
    if (!Array.isArray(body.acceptedCredentials)) {
      return Response.json({ error: "acceptedCredentials must be an array" }, { status: 400 });
    }
    if (
      body.acceptedCredentials.length < MIN_DOMAIN_CREDENTIALS ||
      body.acceptedCredentials.length > MAX_DOMAIN_CREDENTIALS
    ) {
      return Response.json(
        {
          error: `acceptedCredentials must have ${MIN_DOMAIN_CREDENTIALS}–${MAX_DOMAIN_CREDENTIALS} entries`,
        },
        { status: 400 },
      );
    }

    // Validate each credential entry
    for (const ac of body.acceptedCredentials) {
      const badIssuer = validateAddress(ac.issuer, "credential issuer");
      if (badIssuer) return badIssuer;
      const badType = validateCredentialType(ac.credentialType);
      if (badType) return badType;
    }

    // Validate optional domainID (for updates)
    if (body.domainID !== undefined && !DOMAIN_ID_REGEX.test(body.domainID)) {
      return Response.json(
        { error: "Invalid domainID format (expected 64 uppercase hex characters)" },
        { status: 400 },
      );
    }

    const walletResult = requireWallet(body.seed);
    if ("error" in walletResult) return walletResult.error;
    const wallet = walletResult.wallet;

    const client = await getClient(resolveNetwork(body.network));

    const acceptedCredentials: AuthorizeCredential[] = body.acceptedCredentials.map((ac) => ({
      Credential: {
        Issuer: ac.issuer,
        CredentialType: encodeCredentialType(ac.credentialType),
      },
    }));

    const tx: PermissionedDomainSet = {
      TransactionType: "PermissionedDomainSet",
      Account: wallet.address,
      AcceptedCredentials: acceptedCredentials,
    };

    if (body.domainID) {
      tx.DomainID = body.domainID;
    }

    const result = await client.submitAndWait(tx, { wallet });

    const failure = txFailureResponse(result);
    if (failure) return failure;

    const domainID =
      body.domainID ?? extractCreatedLedgerIndex(result.result.meta, "PermissionedDomain");

    return Response.json({ result: result.result, domainID }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err, "Failed to set permissioned domain");
  }
}
