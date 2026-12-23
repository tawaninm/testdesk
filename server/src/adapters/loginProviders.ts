// Google and GitHub behind the port IdentityProvider.
import type { AppConfig } from "../app.ts";
import type { IdentityProvider, LoginProvider } from "../ports.ts";

/** The providers that are set up, Google first. With `fakeIdp` they talk to the fake one (see AppConfig). */
export function createLoginProviders(config: Pick<AppConfig, "oauth" | "fakeIdp">): Partial<Record<LoginProvider, IdentityProvider>> {
  void config;
  throw new Error("not implemented");
}
