import { NextRequest } from "next/server";
import type { PermissionedDomainDelete } from "xrpl";
import { getClient } from "@/lib/xrpl/client";
import { resolveNetwork } from "@/lib/xrpl/networks";
import { DOMAIN_ID_REGEX } from "@/lib/xrpl/constants";
import { validateRequired, requireWallet, submitTxAndRespond, apiErrorResponse } from "@/lib/api";
import type { DeleteDomainRequest } from "@/lib/xrpl/types";

export async function POST(request: NextRequest) {
  try {
    const body: DeleteDomainRequest = await request.json();

    const invalid = validateRequired(body as unknown as Record<string, unknown>, [
      "seed",
      "domainID",
    ]);
    if (invalid) return invalid;

    if (!DOMAIN_ID_REGEX.test(body.domainID)) {
      return Response.json(
        { error: "Invalid domainID format (expected 64 uppercase hex characters)" },
        { status: 400 },
      );
    }

    const walletResult = requireWallet(body.seed);
    if ("error" in walletResult) return walletResult.error;
    const wallet = walletResult.wallet;

    const client = await getClient(resolveNetwork(body.network));

    const tx: PermissionedDomainDelete = {
      TransactionType: "PermissionedDomainDelete",
      Account: wallet.address,
      DomainID: body.domainID,
    };

    return submitTxAndRespond(client, tx, wallet);
  } catch (err) {
    return apiErrorResponse(err, "Failed to delete permissioned domain");
  }
}
