import 'package:campus_find/screens/auth_screen.dart';
import 'package:campus_find/services/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('registration validates password confirmation before API call', (
    tester,
  ) async {
    var requestCount = 0;
    final api = ApiClient(
      client: MockClient((_) async {
        requestCount++;
        return http.Response('{}', 200);
      }),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: AuthScreen(api: api, onSignedIn: (_) {}),
      ),
    );

    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'Campus Student');
    await tester.enterText(fields.at(1), 'campus@example.edu');
    await tester.enterText(fields.at(2), 'CAMPUS-1');
    await tester.enterText(fields.at(3), 'CorrectHorseBattery1!');
    await tester.enterText(fields.at(4), 'DifferentPassword1!');
    await tester.ensureVisible(find.text('Create student account'));
    await tester.tap(find.text('Create student account'));
    await tester.pumpAndSettle();

    expect(find.text('Passwords do not match.'), findsOneWidget);
    expect(requestCount, 0);
  });
}
