import 'dart:convert';
import 'dart:typed_data';

import 'package:campus_find/services/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  group('ApiClient session handling', () {
    test(
      'stores the session cookie and sends it on subsequent requests',
      () async {
        String? savedCookie;
        final requests = <http.Request>[];
        final client = ApiClient(
          readCookie: () async => savedCookie,
          writeCookie: (value) async {
            savedCookie = value;
          },
          client: MockClient((request) async {
            requests.add(request);
            if (request.url.path == '/api/auth/login') {
              return http.Response(
                '{"student":{"id":7,"name":"A Student"}}',
                200,
                headers: {
                  'content-type': 'application/json',
                  'set-cookie': 'campus_find_session=session-token; Path=/; HttpOnly; SameSite=Strict',
                },
              );
            }
            return http.Response(
              '{"student":{"id":7,"name":"A Student"}}',
              200,
              headers: {'content-type': 'application/json'},
            );
          }),
        );

        final login = await client.postJson('/api/auth/login', {
          'email': 'student@example.edu',
          'password': 'long-enough-password',
        });
        await client.getJson('/api/session');

        expect(login['student'], isA<Map<String, dynamic>>());
        expect(savedCookie, 'campus_find_session=session-token');
        expect(requests.last.headers['Cookie'], savedCookie);
      },
    );

    test(
      'returns the API error instead of hiding an unsuccessful response',
      () async {
        final client = ApiClient(
          client: MockClient(
            (_) async => http.Response(
              '{"error":"Please sign in to continue."}',
              401,
              headers: {'content-type': 'application/json'},
            ),
          ),
        );

        await expectLater(
          client.getJson('/api/session'),
          throwsA(
            isA<ApiException>().having(
              (error) => error.message,
              'message',
              'Please sign in to continue.',
            ),
          ),
        );
      },
    );

    test(
      'uploads photos as multipart image content without a fake origin',
      () async {
        http.Request? sentRequest;
        final client = ApiClient(
          readCookie: () async => 'campus_find_session=token',
          client: MockClient((request) async {
            sentRequest = request;
            return http.Response(
              '{"report":{"id":1}}',
              201,
              headers: {'content-type': 'application/json'},
            );
          }),
        );

        await client.createReport(
          {'itemName': 'Blue notebook'},
          photoBytes: Uint8List.fromList([0x89, 0x50, 0x4e, 0x47]),
          photoName: 'notebook.png',
        );

        expect(sentRequest?.headers.containsKey('Origin'), isFalse);
        expect(
          sentRequest?.headers['content-type'],
          startsWith('multipart/form-data;'),
        );
        final body = latin1.decode(sentRequest!.bodyBytes);
        expect(body, contains('name="photo"; filename="notebook.png"'));
        expect(body, contains('content-type: image/png'));
      },
    );
  });
}
