# Google sign-in: create the OAuth client

People sign in to the app with Google only (ADR 0063). Locally and in tests a FAKE Google page is
used (`GOOGLE_SIGNIN_PROVIDER=fake`), so you need nothing for development. Before a real server
goes live, create a Google OAuth client:

1. Open <https://console.cloud.google.com/>, create (or pick) a project for Eigen Estate.
2. **APIs & Services → OAuth consent screen** ("Google Auth Platform → Branding"):
   - User type **External**. App name "Eigen Estate", support email, logo (optional).
   - App domain: your website, and links to the Privacy Notice and Terms (lawyer-approved
     versions ⚖️).
   - Scopes: only `openid`, `email` and `profile` (these need no Google review).
   - Publish the app ("In production"), otherwise only listed test users can sign in.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type **Web application**.
   - **Authorised redirect URI**: the web app's address followed by
     `/api/v1/auth/google/callback`, for example
     `https://app.your-domain.in/api/v1/auth/google/callback`. Add one per environment
     (staging, production). For trying real Google locally:
     `http://localhost:5173/api/v1/auth/google/callback`.
4. Copy the **Client ID** and **Client secret** and type them yourself into the server's `.env`
   (or secret store), never into chat or the repository:

   ```
   GOOGLE_SIGNIN_PROVIDER=google
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```

   `APP_BASE_URL` must be the same address you used in the redirect URI.

5. Restart the API. The log-in page's **Continue with Google** now opens Google's account chooser.

Notes

- Everyone needs a Google account for their email (Gmail or Google Workspace).
- Existing accounts (demo owners, invited people, staff from `pnpm platform:create-admin`) are
  linked the first time someone signs in with a Google account of the same, Google-verified
  email.
- Production refuses to start with `GOOGLE_SIGNIN_PROVIDER=fake` or without the client id and
  secret.
