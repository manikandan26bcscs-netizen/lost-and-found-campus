# Campus Find

Campus Find is a React dashboard with an Express API. It uses Supabase Auth, Postgres, Row Level Security (RLS), and private Storage when configured; without Supabase settings it runs in local SQLite demo mode.

## Requirements

- Node.js 22.5 or newer (the server uses Node's built-in SQLite module)

## Run in VS Code

1. Open this folder in VS Code.
2. In the PowerShell integrated terminal, run `npm.cmd install`.
3. Run `npm.cmd run dev`.
4. Open the Vite URL shown in the terminal (normally `http://127.0.0.1:5173`).

The development command starts the Vite app and API together. In demo mode, student records, sessions, and reports are stored locally in `data/campus-find.sqlite`; passwords are stored as scrypt hashes, never as plain text. Uploaded photos are signature-checked JPG, PNG, or WebP files up to 5 MB and kept in `data/uploads`. Demo data is local to this machine and is not shared with a campus.

## Project structure

- `src/components/` contains reusable interface pieces such as the item card, icon, and notification center.
- `src/pages/` contains page-level views, including student authentication.
- `src/services/` contains shared API request helpers.
- `src/styles/` contains the application and authentication stylesheets.
- `src/utils/` contains item formatting and demo listing data helpers.
- `server/` contains the Express API and storage integrations.
- `supabase/` contains the SQL schema and access policies.

## Production build

Run `npm.cmd run build`, then `npm.cmd start`. The Express server hosts both the built app and API on the `PORT` environment variable (3001 by default).

## Deploying

Deploy this as a Node.js web service, not as static files alone: the Express API handles authentication, reports, claims, notifications, and private image access. Use Node.js 22.5 or newer.

1. Build the production assets with `npm ci` and `npm run build`.
2. Start the service with `npm start`. The server binds to `0.0.0.0` in production and honors the hosting provider's `PORT`.
3. Configure `NODE_ENV=production` and set `APP_ORIGIN` to the exact public site origin (for example `https://find.example.edu`, with no path or trailing slash). Serve through HTTPS so the secure, HttpOnly session cookie works.
4. For a real deployment, configure `SUPABASE_URL` and `SUPABASE_ANON_KEY` as server environment variables and apply the Supabase schema first. Never set a service-role key. Configure Supabase Auth email settings and grant administrator membership as described above.
5. Use one persistent instance and persistent storage if running SQLite demo mode; its database and uploaded photos are local files. For multiple instances or ephemeral hosting, use Supabase mode and a durable deployment strategy for server uploads. Do not expose the API or database to the public without HTTPS and the configured origin.

A separate static frontend host is not supported by the current same-origin API/session setup unless it is reverse-proxied to this Express service under the same public origin.

## Android app preparation

Capacitor dependencies and `capacitor.config.json` are included so the built web UI can be added to an Android wrapper later. On a machine with Android Studio and the Android SDK installed:

1. Run `npm.cmd install`.
2. Add the Android project once with `npm.cmd run android:add`.
3. Build and sync web assets with `npm.cmd run android:sync`.
4. Open the project using `npm.cmd run android:open`, then build/sign an APK or AAB in Android Studio.

The current app expects its API at the same origin (`/api`) and uses HttpOnly, SameSite session cookies. The Capacitor package/config are scaffolding only: before shipping a bundled APK, configure a secure remote API origin and verify cross-origin/native cookie handling and upload origin checks. No APK has been generated or tested as part of this web app setup.

## Flutter / Dart application

A separate native Flutter client is in [`flutter_app/`](./flutter_app/). It keeps the React site intact and uses the existing Express API, so it shares the same SQLite demo or Supabase-backed accounts and records. The Flutter client includes registration/login, item reporting with image upload, search/category/type filters and sorting, item details, claims, private contact requests and chat, notifications, profile editing, and admin moderation/account tools.

### Run on an Android emulator

1. Install Flutter stable, Android Studio, the Android SDK, and a compatible JDK (JDK 17 recommended). Confirm `flutter doctor` and `flutter devices` show no Android toolchain/device blockers.
2. In a PowerShell terminal at the project root, start the API and bind it for emulator access:

   ```powershell
   $env:HOST = "0.0.0.0"
   npm.cmd run server:dev
   ```

   Keep this terminal running. Demo mode is the default when no Supabase variables are configured.
3. In a second terminal:

   ```powershell
   Set-Location .\flutter_app
   flutter pub get
   flutter run -d android --dart-define=API_BASE_URL=http://10.0.2.2:3001
   ```

   `10.0.2.2` routes from the standard Android emulator to the development computer. The Flutter client persists the server session cookie using platform secure storage. Android debug builds allow cleartext HTTP for this local-only development URL; release builds should use HTTPS.
4. For a physical device, use the development computer's LAN IP instead of `10.0.2.2`, keep the API bound to `0.0.0.0`, and allow the API port through the local firewall.

The API's development origin check permits the Flutter native client to submit requests while the server is in development mode. Do not use the development HTTP setup on a public network.

### Supabase with Flutter

Configure Supabase on the existing Express server using the root `.env` setup above and run `supabase/schema.sql`. Flutter talks to the Express API, not directly to Supabase; keep `SUPABASE_URL` and `SUPABASE_ANON_KEY` on the server, and never put them in Dart files or `--dart-define` arguments. Admin access is provisioned using the SQL in the Supabase setup section.

### Build a release APK

Deploy the Express API over HTTPS first, then build the Flutter client with that exact public API origin:

```powershell
Set-Location .\flutter_app
flutter pub get
flutter analyze
flutter test
flutter build apk --release --dart-define=API_BASE_URL=https://find.example.edu
```

The APK is written under `flutter_app\build\app\outputs\flutter-apk\`. For store distribution, configure Android signing and build an app bundle with `flutter build appbundle --release` instead. A release APK/device run requires a working JDK and Android SDK; those platform tools must be installed locally.

The Flutter client's source is organized under `flutter_app/lib/models`, `screens`, `services`, and `widgets`. Its setup notes and API base URL example are in [`flutter_app/README.md`](./flutter_app/README.md) and [`flutter_app/.env.example`](./flutter_app/.env.example).

Registration checks the college email format. In Supabase mode, Supabase Auth manages password credentials and can require email verification. Configure an institution-specific email domain and verification flow before using this for a real campus.

## Student features

- The dashboard separates a student's lost-item reports, found-item reports, claim requests, and private contact requests.
- Students can update their name and student ID from the profile card. Email is displayed but cannot be changed because the app does not yet verify email ownership.
- Claim requests can be approved or rejected by the report owner or an administrator. Set `ADMIN_EMAILS` to a comma-separated list of administrator email addresses before starting the server; approval updates the item status and notifies the claimant.
- Students can send private contact requests about live reports. The reporter must accept before either participant can use the in-app conversation. Community listings and contact responses do not include email addresses or phone numbers.
- The notification inbox tracks claim decisions and possible matches.

## Supabase setup

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql). This creates the requested `students`, `items`, `claims`, `notifications`, and `profiles` tables, the private contact tables, RLS policies, notification triggers, and a private `item-photos` Storage bucket with a 5 MB image limit.
3. Copy `.env.example` to `.env`. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` using the project URL and publishable/anon key from Supabase project settings. Keep these values server-side; never add them to frontend source or use a `VITE_` variable. **Do not use or expose a service-role key.** The server uses the signed-in student's Auth JWT for database and Storage requests so RLS stays in force.
4. Run `npm.cmd install` and `npm.cmd run dev`. The app uses Supabase when both required environment values are present. Supabase Auth handles passwords; Campus Find does not store plaintext passwords.
5. To grant administrator access, register the intended account, then run this in the Supabase SQL Editor, replacing the email:

   ```sql
   INSERT INTO private.admin_users (user_id)
   SELECT id FROM auth.users WHERE lower(email) = lower('admin@college.edu')
   ON CONFLICT (user_id) DO NOTHING;
   ```

   Sign out and back in after changing the administrator list. Admin membership is kept in a private schema and cannot be changed through a student profile.

Supabase email confirmation may be enabled in the project’s Auth settings. When enabled, Campus Find tells new students to verify their email before signing in. The setup SQL creates the private photo bucket and its RLS policies; image content is validated by the server before upload and access uses authenticated, short-lived signed URLs.

If either Supabase setting is missing, Campus Find deliberately stays in local SQLite demo mode and shows a notice in the app. No Supabase key is sent to the browser. The Supabase project starts with a new database; local demo accounts and listings are not automatically migrated.

## Access controls

- Supabase RLS limits profile and student records to the account owner and authorized admins; public listing responses contain names only, not email or student IDs.
- Claim, report moderation, contact-request, account-management, and notification policies are enforced in the database. Private contact messages are visible only to accepted conversation participants.
- Administrator membership is stored in `private.admin_users`. The server does not accept admin identity from browser-supplied profile fields.
- For local demo mode only, `ADMIN_EMAILS` can be set to a comma-separated allowlist before startup. Do not rely on demo mode for a public deployment.
