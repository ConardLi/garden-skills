# How login works in our app (notes from the auth team)

- The SPA redirects to /authorize on the identity provider with PKCE (code_challenge S256).
- The user signs in; the IdP redirects back with ?code=.
- The SPA posts the code + code_verifier to our BFF /session endpoint, never to the IdP directly.
- BFF exchanges the code at the IdP /token endpoint, gets access (5 min) + refresh (8 h) tokens.
- BFF stores tokens in Redis keyed by session id and sets an HttpOnly, SameSite=Lax cookie.
- API calls: SPA → BFF (cookie) → BFF attaches the access token → API gateway verifies JWT (JWKS cached 10 min) → services.
- When the access token expires the BFF refreshes it; if refresh fails the session is deleted and the SPA gets 401 → re-login.
Common questions: why the SPA never sees tokens; what happens on logout (BFF revokes refresh token and deletes the Redis key); where MFA happens (inside the IdP).
