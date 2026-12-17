import { IdentityServiceClient } from "@lovableapis/identity";

import { lovable } from "@/integrations/lovable.server";

let identity: IdentityServiceClient | null = null;

/** Reads the app's accounts. It can see every account, so only admin-checked server code calls it. */
export function getIdentity(): IdentityServiceClient {
  identity ??= new IdentityServiceClient({
    accessTokenProvider: lovable.auth.service.accessTokenProvider({
      resource: "https://identity.lovableapis.com",
      scope: "https://www.lovableapis.com/scope/identity.users.readonly",
    }),
  });
  return identity;
}
