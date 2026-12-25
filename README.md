# Campus Find

Campus Find is a Flutter student app backed by a small Python API. The supported
local setup uses only Flutter and Python's standard library; Node.js, npm, and
Supabase are not needed to run it. The Python API uses SQLite for accounts,
reports, claims, contacts, messages, and notifications.

## Requirements

- Flutter stable, Android SDK, and JDK 17 for Android builds
- Python 3.10 or newer for the local API (no pip packages required)
- An Android emulator or Android phone for running the mobile app

## Start the Python API

From the project root in PowerShell:

```powershell
py -3 python_server\campus_find_api.py
```

If `py` is not available, use:

```powershell
python python_server\campus_find_api.py
```

The API listens on port `3002` and creates `data\campus-find.sqlite` plus
`data\uploads\` on first start. Leave this terminal open while using the app.
This local demo stores all users and records on this computer.

To enable an administrator account, set its email before starting the API, then
register with that same address in the app:

```powershell
$env:CAMPUS_FIND_ADMIN_EMAILS = "admin@college.edu"
py -3 python_server\campus_find_api.py
```

Do not expose this development server to the public internet. Local HTTP is for
development on a trusted network; use HTTPS and a proper production deployment
before handling real student information.

## Run the Flutter app

In a second terminal:

```powershell
Set-Location .\flutter_app
flutter pub get
flutter devices
flutter run -d <device-id>
```

For a standard Android emulator, the app connects to the API at
`http://10.0.2.2:3002` by default. The emulator must be running while the Python
API is running.

For a physical phone, connect the phone and computer to the same trusted Wi-Fi,
allow inbound TCP port `3002` in Windows Firewall, and substitute the computer's
current LAN IP:

```powershell
flutter run -d <device-id> --dart-define=API_BASE_URL=http://192.168.1.20:3002
```

Replace `192.168.1.20` with the computer's actual IPv4 address from `ipconfig`.
Do not use that example address as-is. A built APK retains the API address it
was built with; rebuild when changing networks or the server address.

## Build and verify an Android APK

With Python API setup available separately when launching the app:

```powershell
Set-Location .\flutter_app
flutter pub get
flutter analyze
flutter test
flutter build apk --debug --dart-define=API_BASE_URL=http://10.0.2.2:3002
```

This builds an APK for ARM and x86-64 Android devices. The APK is generated
under `flutter_app\build\app\outputs\flutter-apk\app-debug.apk`. Debug APKs are
for testing, not Play Store distribution. Android release distribution
requires a deployed HTTPS API and a production signing key.

## What works in the local model

- Student registration, login, persistent sign-in, profile editing, and logout
- Lost/found reports, photo upload, item search, category and type filters
- Claims, approval/rejection notifications, and possible-match notifications
- Contact requests and private chat after acceptance
- Administrator report moderation, duplicate/fake report removal, account
  management, and statistics

Passwords are stored as salted PBKDF2 hashes, not plaintext. Existing accounts
in `data\campus-find.sqlite` created by the former local demo API can sign in;
their password hash is upgraded after a successful login. Back up the database
and `data\uploads\` together. Do not commit either directory.

## Project layout

- `flutter_app\lib\` — Flutter screens, item models, networking, and widgets
- `flutter_app\test\` — Flutter client tests
- `python_server\campus_find_api.py` — Python standard-library API and SQLite
- `python_server\test_campus_find_api.py` — API integration tests
- `data\` — local SQLite database and uploaded item photos (created at runtime)
