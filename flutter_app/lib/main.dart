import 'package:material_ui/material_ui.dart';

import 'screens/auth_screen.dart';
import 'screens/home_screen.dart';
import 'services/api_client.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const CampusFindApp());
}

class CampusFindApp extends StatefulWidget {
  const CampusFindApp({super.key});

  @override
  State<CampusFindApp> createState() => _CampusFindAppState();
}

class _CampusFindAppState extends State<CampusFindApp> {
  final _api = ApiClient();
  Map<String, dynamic>? _student;
  bool _checkingSession = true;
  String? _startupError;

  @override
  void initState() {
    super.initState();
    _restoreSession();
  }

  Future<void> _restoreSession() async {
    try {
      await _api.restoreSession();
      final result = await _api.getJson('/api/session');
      if (mounted) {
        setState(() {
          _student = result['student'] as Map<String, dynamic>?;
          _startupError = null;
        });
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _student = null;
          _startupError = error.message;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _startupError = error.toString());
    } finally {
      if (mounted) setState(() => _checkingSession = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    const green = Color(0xFF315D45);
    final theme = ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: green,
        primary: green,
        surface: const Color(0xFFF7F8F3),
      ),
      scaffoldBackgroundColor: const Color(0xFFF7F8F3),
      appBarTheme: const AppBarTheme(
        backgroundColor: Color(0xFFF7F8F3),
        foregroundColor: Color(0xFF25352B),
        centerTitle: false,
        elevation: 0,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: Color(0xFFE2E6DE)),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: Color(0xFFE2E6DE)),
        ),
      ),
      cardTheme: const CardThemeData(color: Colors.white),
    );

    return MaterialApp(
      title: 'Campus Find',
      debugShowCheckedModeBanner: false,
      theme: theme,
      home: _checkingSession
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : _student == null
          ? AuthScreen(
              api: _api,
              startupError: _startupError,
              onSignedIn: (student) {
                setState(() {
                  _student = student;
                  _startupError = null;
                });
              },
            )
          : HomeScreen(
              api: _api,
              student: _student!,
              onStudentUpdated: (student) => setState(() => _student = student),
              onLogout: () async {
                try {
                  await _api.logout();
                  if (mounted) {
                    setState(() => _student = null);
                  }
                } catch (error) {
                  if (mounted && context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('Could not sign out: $error')),
                    );
                  }
                }
              },
            ),
    );
  }
}
