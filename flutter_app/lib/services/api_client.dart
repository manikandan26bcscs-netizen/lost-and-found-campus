import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({http.Client? client, this.readCookie, this.writeCookie})
    : _client = client ?? http.Client(),
      _storage = const FlutterSecureStorage();

  static const _cookieKey = 'campus_find_session_cookie';
  static const _configuredUrl = String.fromEnvironment('API_BASE_URL');
  static const _requestTimeout = Duration(seconds: 15);

  final http.Client _client;
  final FlutterSecureStorage _storage;
  final Future<String?> Function()? readCookie;
  final Future<void> Function(String? value)? writeCookie;
  String? _cookie;

  Uri get baseUri {
    final configured = _configuredUrl.trim();
    if (configured.isNotEmpty) return Uri.parse(configured);
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return Uri.parse('http://10.0.2.2:3001');
    }
    return Uri.parse('http://127.0.0.1:3001');
  }

  Future<void> restoreSession() async {
    _cookie = await (readCookie?.call() ?? _storage.read(key: _cookieKey));
  }

  Uri _uri(String path) => baseUri.resolve(path);

  Map<String, String> _headers({bool json = false}) {
    final headers = <String, String>{'Accept': 'application/json'};
    if (json) headers['Content-Type'] = 'application/json';
    if (_cookie case final cookie? when cookie.isNotEmpty) {
      headers['Cookie'] = cookie;
    }
    return headers;
  }

  Future<Map<String, dynamic>> getJson(String path) async {
    final response = await _client
        .get(_uri(path), headers: _headers())
        .timeout(_requestTimeout);
    await _saveCookies(response);
    return _decode(response);
  }

  Future<Map<String, dynamic>> postJson(
    String path,
    Map<String, dynamic> body,
  ) async {
    final response = await _client
        .post(_uri(path), headers: _headers(json: true), body: jsonEncode(body))
        .timeout(_requestTimeout);
    await _saveCookies(response);
    return _decode(response);
  }

  Future<Map<String, dynamic>> patchJson(
    String path,
    Map<String, dynamic> body,
  ) async {
    final response = await _client
        .patch(
          _uri(path),
          headers: _headers(json: true),
          body: jsonEncode(body),
        )
        .timeout(_requestTimeout);
    await _saveCookies(response);
    return _decode(response);
  }

  Future<void> delete(String path) async {
    final response = await _client
        .delete(_uri(path), headers: _headers(json: true), body: '{}')
        .timeout(_requestTimeout);
    await _saveCookies(response);
    _ensureSuccess(response);
  }

  Future<Map<String, dynamic>> createReport(
    Map<String, String> fields, {
    Uint8List? photoBytes,
    String? photoName,
  }) async {
    final request = http.MultipartRequest('POST', _uri('/api/reports'))
      ..headers.addAll(_headers())
      ..fields.addAll(fields);
    if (photoBytes != null && photoName != null) {
      final extension = photoName.split('.').last.toLowerCase();
      final mediaType = switch (extension) {
        'jpg' || 'jpeg' => MediaType('image', 'jpeg'),
        'png' => MediaType('image', 'png'),
        'webp' => MediaType('image', 'webp'),
        _ => throw const ApiException('Choose a JPG, PNG, or WebP photo.'),
      };
      request.files.add(
        http.MultipartFile.fromBytes(
          'photo',
          photoBytes,
          filename: photoName,
          contentType: mediaType,
        ),
      );
    }
    final response = await http.Response.fromStream(
      await _client.send(request).timeout(_requestTimeout),
    ).timeout(_requestTimeout);
    await _saveCookies(response);
    return _decode(response);
  }

  Future<Uint8List> getBytes(String path) async {
    final response = await _client
        .get(_uri(path), headers: _headers())
        .timeout(_requestTimeout);
    await _saveCookies(response);
    _ensureSuccess(response);
    return response.bodyBytes;
  }

  Future<void> logout() async {
    try {
      final response = await _client
          .post(
            _uri('/api/auth/logout'),
            headers: _headers(json: true),
            body: '{}',
          )
          .timeout(_requestTimeout);
      _ensureSuccess(response);
    } finally {
      _cookie = null;
      await _persistCookie(null);
    }
  }

  Future<void> _saveCookies(http.Response response) async {
    final rawHeaders = response.headers['set-cookie'];
    if (rawHeaders == null || rawHeaders.isEmpty) return;
    final cookiePairs = <String>[];
    for (final part in rawHeaders.split(RegExp(r',(?=[^;,]+=)'))) {
      final pair = part.trim().split(';').first.trim();
      if (pair.contains('=')) cookiePairs.add(pair);
    }
    if (cookiePairs.isEmpty) return;
    _cookie = cookiePairs.join('; ');
    await _persistCookie(_cookie);
  }

  Future<void> _persistCookie(String? value) async {
    if (writeCookie != null) {
      await writeCookie!(value);
    } else if (value == null) {
      await _storage.delete(key: _cookieKey);
    } else {
      await _storage.write(key: _cookieKey, value: value);
    }
  }

  Map<String, dynamic> _decode(http.Response response) {
    if (response.statusCode == 204) return <String, dynamic>{};
    dynamic body;
    try {
      body = jsonDecode(utf8.decode(response.bodyBytes));
    } on FormatException {
      body = null;
    }
    _ensureSuccess(response, body);
    if (body is Map<String, dynamic>) return body;
    return <String, dynamic>{};
  }

  void _ensureSuccess(http.Response response, [dynamic body]) {
    if (response.statusCode >= 200 && response.statusCode < 300) return;
    final message = body is Map<String, dynamic>
        ? body['error'] as String? ?? 'Request failed (${response.statusCode}).'
        : 'Request failed (${response.statusCode}).';
    throw ApiException(message, statusCode: response.statusCode);
  }
}
