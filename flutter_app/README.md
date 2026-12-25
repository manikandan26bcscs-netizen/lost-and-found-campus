# Campus Find Flutter client

This Flutter/Dart app is a separate native client for the Campus Find Express API. It does not replace the React web app or connect directly to Supabase.

## Requirements

- Flutter stable and Dart from the Flutter SDK
- Android Studio, Android SDK, and a JDK (JDK 17 recommended) for Android builds
- The Campus Find API running on the development machine or deployed over HTTPS

## Run on the Android emulator

From the repository root, start the API so the emulator can reach the host:

```powershell
$env:HOST = "0.0.0.0"
npm.cmd run server:dev
```

In another terminal:

```powershell
Set-Location .\flutter_app
flutter pub get
flutter run -d android --dart-define=API_BASE_URL=http://10.0.2.2:3001
```

Use the development computer's LAN IP instead of `10.0.2.2` for a physical device. Allow inbound connections to port 3001 through the local firewall. Android debug mode permits cleartext only to support this local development setup.

## Use Supabase

Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in the server's root `.env` file and apply `supabase/schema.sql` as documented in the root README. Flutter uses the server API, so Supabase credentials must not be added to this client.

## Test and build

```powershell
flutter analyze
flutter test
flutter build apk --release --dart-define=API_BASE_URL=https://find.example.edu
```

Use the deployed HTTPS API origin for a release build. Configure Android signing before distributing an APK/AAB. Android build and device execution require a working JDK and Android SDK.

## Features

- Student registration, login, session restore, and logout
- Dashboard counts and recent reports
- Item report creation with image validation, preview, and upload
- Search, category and Lost/Found filters, and newest/oldest sorting
- Item details, claim requests and reporter/admin claim decisions
- Private contact requests and accepted in-app messages
- Notifications and unread count
- Student profile editing and administrator report/account tools

The API host can be overridden with `--dart-define=API_BASE_URL=...`. If omitted, the Android emulator address defaults to `http://10.0.2.2:3001`.
