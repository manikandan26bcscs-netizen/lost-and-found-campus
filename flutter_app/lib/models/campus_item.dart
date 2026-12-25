class CampusItem {
  const CampusItem({
    required this.id,
    required this.name,
    required this.category,
    required this.type,
    required this.description,
    required this.date,
    required this.location,
    required this.status,
    required this.createdAt,
    this.time,
    this.photoUrl,
    this.studentName,
    this.isOwn = false,
  });

  final String id;
  final String name;
  final String category;
  final String type;
  final String description;
  final String date;
  final String location;
  final String status;
  final String createdAt;
  final String? time;
  final String? photoUrl;
  final String? studentName;
  final bool isOwn;

  bool get isClaimed => status == 'Claimed';

  CampusItem copyWith({String? studentName, bool? isOwn}) => CampusItem(
    id: id,
    name: name,
    category: category,
    type: type,
    description: description,
    date: date,
    time: time,
    location: location,
    status: status,
    createdAt: createdAt,
    photoUrl: photoUrl,
    studentName: studentName ?? this.studentName,
    isOwn: isOwn ?? this.isOwn,
  );

  factory CampusItem.fromJson(Map<String, dynamic> json) => CampusItem(
    id: json['id'].toString(),
    name: json['itemName'] as String? ?? 'Untitled item',
    category: json['category'] as String? ?? 'Accessories',
    type: json['type'] as String? ?? 'Lost',
    description: json['description'] as String? ?? '',
    date: json['itemDate'] as String? ?? '',
    time: json['itemTime'] as String?,
    location: json['location'] as String? ?? '',
    status: json['status'] as String? ?? 'Open',
    createdAt: json['createdAt'] as String? ?? '',
    photoUrl: json['photoUrl'] as String?,
    studentName: json['studentName'] as String?,
  );
}
