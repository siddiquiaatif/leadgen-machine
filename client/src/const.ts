export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

// Navigate to the server-side Google OAuth starter. The server mints and stores
// the one-time CSRF nonce in an HttpOnly cookie before redirecting to Google.
export const startLogin = () => {
  const url = new URL("/api/auth/google/start", window.location.origin);
  url.searchParams.set("origin", window.location.origin);
  window.location.assign(url.toString());
};
