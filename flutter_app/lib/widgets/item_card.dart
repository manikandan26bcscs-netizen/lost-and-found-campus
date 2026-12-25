import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../models/campus_item.dart';

class ItemCard extends StatelessWidget {
  const ItemCard({required this.item, required this.onTap, super.key});

  final CampusItem item;
  final VoidCallback onTap;

  static const _green = Color(0xFF315D45);
  static const _ink = Color(0xFF25352B);

  @override
  Widget build(BuildContext context) {
    final found = item.type == 'Found';
    return Card(
      clipBehavior: Clip.antiAlias,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(20),
        side: const BorderSide(color: Color(0xFFE7EAE2)),
      ),
      child: InkWell(
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              height: 126,
              width: double.infinity,
              color: const Color(0xFFF0F2E9),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Center(
                    child: item.photoUrl == null
                        ? Icon(
                            _iconFor(item.category),
                            size: 50,
                            color: _green.withValues(alpha: .72),
                          )
                        : _PhotoView(photoUrl: item.photoUrl!),
                  ),
                  Positioned(
                    left: 12,
                    top: 12,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: item.isClaimed
                            ? const Color(0xFFE8E8E2)
                            : found
                            ? const Color(0xFFE4EFE4)
                            : const Color(0xFFFFEEE4),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 11,
                          vertical: 6,
                        ),
                        child: Text(
                          item.isClaimed
                              ? 'Claimed'
                              : found
                              ? 'Found item'
                              : 'Lost item',
                          style: TextStyle(
                            color: item.isClaimed
                                ? Colors.black54
                                : found
                                ? _green
                                : const Color(0xFFA6562E),
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(15, 13, 15, 15),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    item.category.toUpperCase(),
                    style: const TextStyle(
                      color: _green,
                      fontSize: 10,
                      letterSpacing: 1.1,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    item.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: _ink,
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      const Icon(Icons.place_outlined, size: 15, color: _green),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          item.location,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: Colors.black54,
                            fontSize: 12,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  IconData _iconFor(String category) => switch (category) {
    'Electronics' => Icons.headphones_outlined,
    'Books' => Icons.menu_book_outlined,
    'ID cards' => Icons.badge_outlined,
    'Bags' => Icons.backpack_outlined,
    'Keys' => Icons.key_outlined,
    _ => Icons.water_drop_outlined,
  };
}

class _PhotoView extends StatelessWidget {
  const _PhotoView({required this.photoUrl});
  final String photoUrl;

  @override
  Widget build(BuildContext context) {
    final api = ApiImageProvider.of(context);
    return FutureBuilder(
      future: api(photoUrl),
      builder: (context, snapshot) {
        if (!snapshot.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        return Image.memory(snapshot.data!, fit: BoxFit.cover);
      },
    );
  }
}

typedef PhotoLoader = Future<Uint8List> Function(String path);

class ApiImageProvider extends InheritedWidget {
  const ApiImageProvider({
    required this.loadPhoto,
    required super.child,
    super.key,
  });
  final PhotoLoader loadPhoto;

  static PhotoLoader of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ApiImageProvider>()!.loadPhoto;

  @override
  bool updateShouldNotify(ApiImageProvider oldWidget) =>
      loadPhoto != oldWidget.loadPhoto;
}
