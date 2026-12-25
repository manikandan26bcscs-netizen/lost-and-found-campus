# Campus Find Flutter app

This is the native Flutter client. It talks to the Python standard-library API
in `..\python_server\campus_find_api.py`; Node.js, npm, Supabase credentials, and
extra Python packages are not required for local use.

## Start

First run the API from the project root:

```powershell
py -3 python_server\campus_find_api.py
```

Then open another PowerShell terminal:

```powershell
Set-Location .\flutter_app
flutter pub get
flutter run -d <device-id>
```

The default Android API address is `http://10.0.2.2:3001`, which routes from a
standard Android emulator to the development computer. Keep the Python API
running while using the app.

For a physical phone on the same Wi-Fi, use the computer's current LAN IP and
allow inbound TCP port `3001` through Windows Firewall:

```powershell
flutter run -d <device-id> --dart-define=API_BASE_URL=http://192.168.1.20:3001
```

Replace the sample address with the computer's IPv4 address from `ipconfig`.
The API listens on all local network interfaces for emulator/phone access. Use
this HTTP setup only on a trusted development network; it is not a production
deployment.

Set `CAMPUS_FIND_ADMIN_EMAILS` in the API terminal before starting the server
to allow registration of an administrator account. See the root `README.md`
for the complete setup and APK build instructions.

## Checks

```powershell
flutter analyze
flutter test
flutter build apk --debug
```

For a physical device, pass its reachable API address to the build with
`--dart-define=API_BASE_URL=http://<computer-ip>:3001`.
