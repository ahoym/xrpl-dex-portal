import { NextRequest } from "next/server";
import {
  getAndValidateAddress,
  getXrplClient,
  apiErrorResponse,
  isAccountNotFound,
} from "@/lib/api";
import { decodeCredentialType } from "@/lib/xrpl/credentials";
import type { DomainInfo } from "@/lib/types";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string }> },
) {
  try {
    const addressOrError = await getAndValidateAddress(params);
    if (addressOrError instanceof Response) return addressOrError;
    const address = addressOrError;

    const client = await getXrplClient(request);

    let objects: Array<{
      index: string;
      Owner?: string;
      AcceptedCredentials: Array<{
        Credential: { Issuer: string; CredentialType: string };
      }>;
      Sequence: number;
    }>;
    try {
      const response = await client.request({
        command: "account_objects",
        account: address,
        type: "permissioned_domain",
        ledger_index: "validated",
      });
      objects = response.result.account_objects as typeof objects;
    } catch (err: unknown) {
      if (isAccountNotFound(err)) {
        return Response.json({ address, domains: [] });
      }
      throw err;
    }

    const domains: DomainInfo[] = objects.map((obj) => ({
      domainID: obj.index,
      owner: obj.Owner ?? address,
      acceptedCredentials: obj.AcceptedCredentials.map((ac) => ({
        issuer: ac.Credential.Issuer,
        credentialType: decodeCredentialType(ac.Credential.CredentialType),
      })),
      sequence: obj.Sequence,
    }));

    return Response.json({ address, domains });
  } catch (err) {
    return apiErrorResponse(err, "Failed to fetch domains");
  }
}
