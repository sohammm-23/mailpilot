# Google Cloud setup (one-time, ~10 minutes)

This needs your own Google account, so you do it once by hand. Everything stays free.

## 1. Create the project
1. Go to https://console.cloud.google.com/projectcreate
2. Name it anything (e.g. `mailpilot-dev`) → **Create** → make sure it's selected in the top bar.

## 2. Enable the APIs
Open each link and click **Enable**:
- Gmail API: https://console.cloud.google.com/apis/library/gmail.googleapis.com
- Google Calendar API: https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
- Google Sheets API: https://console.cloud.google.com/apis/library/sheets.googleapis.com
- Google Drive API: https://console.cloud.google.com/apis/library/drive.googleapis.com
- (later, M6) Cloud Pub/Sub API: https://console.cloud.google.com/apis/library/pubsub.googleapis.com

## 3. OAuth consent screen (Google Auth Platform)
1. https://console.cloud.google.com/auth/overview → **Get started**
2. App name: `mailpilot (dev)`, support email: your email.
3. Audience: **External**.
4. Contact email: your email → finish.
5. **Audience** page → keep publishing status **Testing** → **Add users** → add your Gmail
   (and any friends, max 100).
6. **Data access** page → **Add or remove scopes** → add:
   - `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.freebusy`
   - `https://www.googleapis.com/auth/calendar.settings.readonly`
   - `https://www.googleapis.com/auth/drive.file` (Sheets/Drive — only files mailpilot creates)
   → **Save**.

## 4. OAuth client
1. https://console.cloud.google.com/auth/clients → **Create client**
2. Type: **Web application**, name `mailpilot-local`.
3. Authorized JavaScript origins: `http://localhost:3000`
4. Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google`
5. **Create** → copy the **Client ID** and **Client secret**.

## 5. Put them in the app
In `~/Desktop/mailpilot/.env.local`:
```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

## 6. Free AI keys (default model pool)
- Gemini: https://aistudio.google.com/apikey → **Create API key** → `GEMINI_API_KEY=...
- Groq (fallback): https://console.groq.com/keys → **Create API Key** → `GROQ_API_KEY=...

## Known limits of testing mode
- Only the test users you added can sign in (max 100).
- Google expires sign-ins for testing-mode apps after **7 days** — you'll need to reconnect weekly.
  Removing this needs Google verification (and a paid CASA review for `gmail.modify`).
- You'll see a "Google hasn't verified this app" warning when signing in — click
  **Continue**. That's expected for your own dev app.
