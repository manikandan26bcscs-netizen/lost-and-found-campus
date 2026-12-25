import 'dart:convert';

import 'package:campus_find/screens/home_screen.dart';
import 'package:campus_find/services/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('dashboard and listing search load from the API', (tester) async {
    final api = ApiClient(
      readCookie: () async => 'campus_find_session=test',
      client: MockClient((request) async {
        final Map<String, dynamic> response = switch (request.url.path) {
          '/api/community/reports' => {
            'reports': [
              {
                'id': 42,
                'itemName': 'Blue notebook',
                'category': 'Books',
                'type': 'Found',
                'description': 'A notebook on the table',
                'itemDate': '2026-12-25',
                'itemTime': '09:30',
                'location': 'North Library',
                'status': 'Open',
                'createdAt': '2026-12-25 09:30:00',
                'studentName': 'Another Student',
              },
            ],
          },
          '/api/reports' => {'reports': <dynamic>[]},
          '/api/claims' => {'claims': <dynamic>[]},
          '/api/contacts' => {'contacts': <dynamic>[]},
          '/api/notifications' => {
            'notifications': <dynamic>[],
            'unreadCount': 0,
          },
          _ => <String, dynamic>{},
        };
        return http.Response(
          jsonEncode(response),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: HomeScreen(
          api: api,
          student: {
            'id': 1,
            'name': 'Campus Student',
            'email': 'student@example.edu',
            'studentId': 'CAMPUS-1',
            'isAdmin': false,
          },
          onStudentUpdated: (_) {},
          onLogout: () async {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Welcome back, Campus.'), findsOneWidget);
    await tester.tap(find.text('Explore').last);
    await tester.pumpAndSettle();
    expect(find.text('Blue notebook'), findsOneWidget);
    await tester.enterText(find.byType(TextField).first, 'North Library');
    await tester.pumpAndSettle();
    expect(find.text('Blue notebook'), findsOneWidget);
  });
}
