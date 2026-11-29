// Copied to clients/web/src/auth/types.ts; keep the two alike.
export interface AuthSession {
  name: string;
  username: string;
}

/** The only surface the rest of the app sees. Everything MSAL-specific stays behind it. */
export interface Auth {
  readonly kind: "entra" | "fake";
  /** Completes any pending redirect and returns the signed-in account, if any. */
  init(): Promise<AuthSession | null>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** A fresh access token for the Web API. */
  getToken(): Promise<string>;
  /** Dashboard only, not in the web copy: a token for another resource (the dealer's live log).
   * Silent unless `interactive`, which may open a popup. Never redirects. */
  getTokenFor(scope: string, interactive?: boolean): Promise<string>;
}
