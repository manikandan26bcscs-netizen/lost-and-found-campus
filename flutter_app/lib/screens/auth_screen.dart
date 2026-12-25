import 'package:material_ui/material_ui.dart';

import '../services/api_client.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({
    required this.api,
    required this.onSignedIn,
    this.startupError,
    super.key,
  });

  final ApiClient api;
  final ValueChanged<Map<String, dynamic>> onSignedIn;
  final String? startupError;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _studentId = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _register = false;
  bool _busy = false;
  String? _error;
  String? _notice;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _studentId.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final result = await widget.api.postJson(
        _register ? '/api/auth/register' : '/api/auth/login',
        {
          'email': _email.text.trim(),
          'password': _password.text,
          if (_register) ...{
            'name': _name.text.trim(),
            'studentId': _studentId.text.trim(),
            'passwordConfirmation': _confirm.text,
          },
        },
      );
      if (result['verificationRequired'] == true) {
        setState(
          () => _notice =
              'Account created. Verify your college email, then sign in.',
        );
      } else if (result['student'] is Map<String, dynamic>) {
        widget.onSignedIn(result['student'] as Map<String, dynamic>);
      } else {
        setState(
          () => _error = 'The server returned an invalid sign-in result.',
        );
      }
    } on ApiException catch (error) {
      setState(() => _error = error.message);
    } catch (error) {
      setState(() => _error = 'Could not reach the Campus Find server: $error');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String? _required(String? value, String label, {int min = 2, int max = 80}) {
    final text = value?.trim() ?? '';
    if (text.length < min || text.length > max) {
      return '$label must be $min–$max characters.';
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(22),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Card(
              elevation: 0,
              color: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(28),
                side: const BorderSide(color: Color(0xFFE7EAE2)),
              ),
              child: Padding(
                padding: const EdgeInsets.all(26),
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 44,
                            height: 44,
                            decoration: BoxDecoration(
                              color: theme.colorScheme.primary,
                              borderRadius: BorderRadius.circular(14),
                            ),
                            alignment: Alignment.center,
                            child: const Text(
                              'c.',
                              style: TextStyle(
                                fontWeight: FontWeight.w900,
                                fontSize: 24,
                                color: Colors.white,
                              ),
                            ),
                          ),
                          const SizedBox(width: 11),
                          const Text(
                            'campusfind',
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 21,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 32),
                      Text(
                        _register ? 'Join your campus' : 'Welcome back',
                        style: theme.textTheme.headlineMedium?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        _register
                            ? 'Create a student account to report and find items.'
                            : 'Sign in to your campus lost-and-found.',
                      ),
                      if (widget.startupError != null) ...[
                        const SizedBox(height: 12),
                        _MessageBox(text: widget.startupError!, isError: true),
                      ],
                      const SizedBox(height: 22),
                      SegmentedButton<bool>(
                        segments: const [
                          ButtonSegment(value: false, label: Text('Sign in')),
                          ButtonSegment(
                            value: true,
                            label: Text('Create account'),
                          ),
                        ],
                        selected: {_register},
                        onSelectionChanged: (value) => setState(() {
                          _register = value.first;
                          _error = null;
                          _notice = null;
                        }),
                      ),
                      const SizedBox(height: 20),
                      if (_register) ...[
                        TextFormField(
                          controller: _name,
                          decoration: const InputDecoration(
                            labelText: 'Student name',
                          ),
                          validator: (value) => _required(value, 'Name'),
                          textCapitalization: TextCapitalization.words,
                        ),
                        const SizedBox(height: 13),
                      ],
                      TextFormField(
                        controller: _email,
                        decoration: const InputDecoration(
                          labelText: 'College email',
                        ),
                        keyboardType: TextInputType.emailAddress,
                        validator: (value) {
                          final email = value?.trim() ?? '';
                          if (!RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')
                              .hasMatch(email)) {
                            return 'Enter a valid college email address.';
                          }
                          return null;
                        },
                      ),
                      if (_register) ...[
                        const SizedBox(height: 13),
                        TextFormField(
                          controller: _studentId,
                          decoration: const InputDecoration(
                            labelText: 'Student ID',
                          ),
                          validator: (value) =>
                              _required(value, 'Student ID', max: 40),
                        ),
                      ],
                      const SizedBox(height: 13),
                      TextFormField(
                        controller: _password,
                        decoration: const InputDecoration(
                          labelText: 'Password',
                        ),
                        obscureText: true,
                        validator: (value) {
                          final text = value ?? '';
                          if (text.length < 10 || text.length > 128) {
                            return 'Use a password between 10 and 128 characters.';
                          }
                          return null;
                        },
                      ),
                      if (_register) ...[
                        const SizedBox(height: 13),
                        TextFormField(
                          controller: _confirm,
                          decoration: const InputDecoration(
                            labelText: 'Confirm password',
                          ),
                          obscureText: true,
                          validator: (value) => value != _password.text
                              ? 'Passwords do not match.'
                              : null,
                        ),
                      ],
                      if (_error != null) ...[
                        const SizedBox(height: 15),
                        _MessageBox(text: _error!, isError: true),
                      ],
                      if (_notice != null) ...[
                        const SizedBox(height: 15),
                        _MessageBox(text: _notice!, isError: false),
                      ],
                      const SizedBox(height: 20),
                      FilledButton(
                        onPressed: _busy ? null : _submit,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 13),
                          child: _busy
                              ? const SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Colors.white,
                                  ),
                                )
                              : Text(
                                  _register
                                      ? 'Create student account'
                                      : 'Sign in',
                                ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      const Text(
                        'Your student details stay private to your account.',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: Colors.black54, fontSize: 12),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MessageBox extends StatelessWidget {
  const _MessageBox({required this.text, required this.isError});

  final String text;
  final bool isError;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: isError ? const Color(0xFFFFEFEC) : const Color(0xFFEAF4E9),
      borderRadius: BorderRadius.circular(12),
    ),
    child: Text(
      text,
      style: TextStyle(
        color: isError ? const Color(0xFF9C352A) : const Color(0xFF315D45),
      ),
    ),
  );
}
