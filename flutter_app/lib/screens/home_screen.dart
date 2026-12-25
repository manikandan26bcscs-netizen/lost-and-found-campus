import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:image_picker/image_picker.dart';

import '../models/campus_item.dart';
import '../services/api_client.dart';
import '../widgets/item_card.dart';

const _categories = [
  'All items',
  'Electronics',
  'Books',
  'ID cards',
  'Bags',
  'Keys',
  'Accessories',
];
const _green = Color(0xFF315D45);
const _ink = Color(0xFF25352B);

class HomeScreen extends StatefulWidget {
  const HomeScreen({
    required this.api,
    required this.student,
    required this.onStudentUpdated,
    required this.onLogout,
    super.key,
  });

  final ApiClient api;
  final Map<String, dynamic> student;
  final ValueChanged<Map<String, dynamic>> onStudentUpdated;
  final Future<void> Function() onLogout;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  bool _loading = true;
  String? _loadError;
  String _query = '';
  String _category = 'All items';
  String _type = 'All';
  bool _newestFirst = true;
  List<CampusItem> _items = [];
  List<CampusItem> _myReports = [];
  List<Map<String, dynamic>> _claims = [];
  List<Map<String, dynamic>> _contacts = [];
  List<Map<String, dynamic>> _notifications = [];
  Map<String, dynamic>? _adminData;
  int _unread = 0;

  bool get _isAdmin => widget.student['isAdmin'] == true;

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final results = await Future.wait([
        widget.api.getJson('/api/community/reports'),
        widget.api.getJson('/api/reports'),
        widget.api.getJson('/api/claims'),
        widget.api.getJson('/api/contacts'),
        widget.api.getJson('/api/notifications'),
        if (_isAdmin) widget.api.getJson('/api/admin/overview'),
      ]);
      final community = _maps(results[0]['reports']);
      final own = _maps(results[1]['reports']);
      final userId = widget.student['id'];
      final ownIds = own.map((report) => report['id'].toString()).toSet();
      final ownerMap = <String, String>{};
      for (final report in own) {
        ownerMap[report['id'].toString()] =
            widget.student['name'] as String? ?? '';
      }
      _items = community.map(CampusItem.fromJson).toList();
      _items = _items.map((item) {
        final owner = ownerMap[item.id];
        return item.copyWith(
          studentName: owner,
          isOwn: ownIds.contains(item.id),
        );
      }).toList();
      _myReports = own
          .map(CampusItem.fromJson)
          .map(
            (item) => item.copyWith(
              studentName: widget.student['name'] as String?,
              isOwn: true,
            ),
          )
          .toList();
      _claims = _maps(results[2]['claims']);
      _contacts = _maps(results[3]['contacts']);
      _notifications = _maps(results[4]['notifications']);
      _unread = (results[4]['unreadCount'] as num?)?.toInt() ?? 0;
      if (_isAdmin) _adminData = results[5];
      if (userId == null) {
        throw const ApiException('Student session is missing.');
      }
      if (mounted) setState(() => _loading = false);
    } catch (error) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadError = error.toString();
        });
      }
    }
  }

  List<Map<String, dynamic>> _maps(dynamic value) {
    if (value is! List) return [];
    return value.whereType<Map<String, dynamic>>().toList();
  }

  void _message(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _perform(Future<void> Function() action, String success) async {
    try {
      await action();
      await _loadData();
      _message(success);
    } catch (error) {
      _message(error.toString());
    }
  }

  List<CampusItem> get _filteredItems {
    final needle = _query.trim().toLowerCase();
    final filtered = _items.where((item) {
      final matchesCategory =
          _category == 'All items' || item.category == _category;
      final matchesType = _type == 'All' || item.type == _type;
      final searchText = '${item.name} ${item.category} ${item.location}'
          .toLowerCase();
      return matchesCategory &&
          matchesType &&
          (needle.isEmpty || searchText.contains(needle));
    }).toList();
    filtered.sort((a, b) {
      final aDate = DateTime.tryParse(a.createdAt) ?? DateTime(1970);
      final bDate = DateTime.tryParse(b.createdAt) ?? DateTime(1970);
      return _newestFirst ? bDate.compareTo(aDate) : aDate.compareTo(bDate);
    });
    return filtered;
  }

  Future<void> _showReportForm({String type = 'Lost'}) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => _ReportForm(api: widget.api, initialType: type),
    );
    if (saved == true) {
      await _loadData();
      _message('Your report was submitted.');
    }
  }

  Future<void> _openItem(CampusItem item) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => ApiImageProvider(
        loadPhoto: widget.api.getBytes,
        child: _ItemDetails(
          item: item,
          student: widget.student,
          claims: _claims,
          contacts: _contacts,
          onClaim: () => _openMessageForm(
            title: 'Request to claim',
            endpoint: '/api/reports/${item.id}/claims',
            label: 'Details to verify this is yours',
            minimum: 10,
            maximum: 500,
            success: 'Claim request sent.',
          ),
          onContact: () => _openMessageForm(
            title: 'Contact the reporter privately',
            endpoint: '/api/reports/${item.id}/contact-requests',
            label: 'Your message',
            minimum: 10,
            maximum: 500,
            success: 'Private contact request sent.',
          ),
          onReportFound: () => _showReportForm(type: 'Found'),
          onRefresh: _loadData,
          onMessage: _message,
          onOpenChat: _openChat,
        ),
      ),
    );
  }

  Future<void> _openMessageForm({
    required String title,
    required String endpoint,
    required String label,
    required int minimum,
    required int maximum,
    required String success,
  }) async {
    final controller = TextEditingController();
    final formKey = GlobalKey<FormState>();
    final message = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Form(
          key: formKey,
          child: TextFormField(
            controller: controller,
            autofocus: true,
            minLines: 3,
            maxLines: 5,
            maxLength: maximum,
            decoration: InputDecoration(
              labelText: label,
              alignLabelWithHint: true,
            ),
            validator: (value) {
              final text = value?.trim() ?? '';
              if (text.length < minimum || text.length > maximum) {
                return 'Enter between $minimum and $maximum characters.';
              }
              return null;
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () {
              if (formKey.currentState!.validate()) {
                Navigator.pop(context, controller.text.trim());
              }
            },
            child: const Text('Send'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (message == null) return;
    await _perform(() async {
      await widget.api.postJson(endpoint, {'message': message});
    }, success);
  }

  Future<void> _decideClaim(Map<String, dynamic> claim, String decision) async {
    await _perform(() async {
      await widget.api.postJson('/api/claims/${claim['id']}/decision', {
        'decision': decision,
      });
    }, 'Claim request $decision'.toLowerCase());
  }

  Future<void> _decideContact(
    Map<String, dynamic> contact,
    String decision,
  ) async {
    await _perform(() async {
      await widget.api.postJson('/api/contacts/${contact['id']}/decision', {
        'decision': decision,
      });
    }, 'Contact request $decision'.toLowerCase());
  }

  Future<void> _markNotification(Map<String, dynamic> notification) async {
    final id = notification['id'];
    await _perform(() async {
      await widget.api.patchJson('/api/notifications/$id/read', {});
    }, 'Notification marked as read.');
  }

  Future<void> _markAllRead() async {
    await _perform(() async {
      await widget.api.postJson('/api/notifications/read-all', {});
    }, 'All notifications marked as read.');
  }

  Future<void> _editProfile() async {
    final name = TextEditingController(text: widget.student['name'] as String?);
    final studentId = TextEditingController(
      text: widget.student['studentId'] as String?,
    );
    final formKey = GlobalKey<FormState>();
    final result = await showDialog<Map<String, String>>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Edit student profile'),
        content: Form(
          key: formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextFormField(
                controller: name,
                decoration: const InputDecoration(labelText: 'Student name'),
                validator: (value) => _lengthError(value, 'Name', 2, 80),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: studentId,
                decoration: const InputDecoration(labelText: 'Student ID'),
                validator: (value) => _lengthError(value, 'Student ID', 2, 40),
              ),
              const SizedBox(height: 12),
              TextFormField(
                initialValue: widget.student['email'] as String? ?? '',
                readOnly: true,
                decoration: const InputDecoration(
                  labelText: 'College email',
                  helperText: 'Email changes need ownership verification.',
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () {
              if (formKey.currentState!.validate()) {
                Navigator.pop(context, {
                  'name': name.text.trim(),
                  'studentId': studentId.text.trim(),
                });
              }
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
    name.dispose();
    studentId.dispose();
    if (result == null) return;
    try {
      final response = await widget.api.patchJson('/api/profile', result);
      final updated =
          response['student'] as Map<String, dynamic>? ?? widget.student;
      widget.onStudentUpdated(updated);
      await _loadData();
      _message('Profile updated.');
    } catch (error) {
      _message(error.toString());
    }
  }

  String? _lengthError(String? value, String label, int min, int max) {
    final length = value?.trim().length ?? 0;
    return length < min || length > max
        ? '$label must be $min–$max characters.'
        : null;
  }

  Future<void> _adminModerate(
    Map<String, dynamic> report,
    String status,
  ) async {
    await _perform(() async {
      await widget.api.patchJson(
        '/api/admin/reports/${report['id']}/moderation',
        {'status': status},
      );
    }, 'Listing $status.');
  }

  Future<void> _adminDelete(Map<String, dynamic> report) async {
    final accepted = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete listing?'),
        content: Text('Permanently delete "${report['itemName']}"?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (accepted != true) return;
    await _perform(
      () => widget.api.delete('/api/admin/reports/${report['id']}'),
      'Listing deleted.',
    );
  }

  Future<void> _adminStudent(Map<String, dynamic> student) async {
    final nextStatus = student['accountStatus'] == 'Active'
        ? 'Disabled'
        : 'Active';
    await _perform(() async {
      await widget.api.patchJson(
        '/api/admin/students/${student['id']}/status',
        {'status': nextStatus},
      );
    }, 'Student account $nextStatus.');
  }

  @override
  Widget build(BuildContext context) {
    final destinations = <NavigationDestination>[
      const NavigationDestination(
        icon: Icon(Icons.space_dashboard_outlined),
        selectedIcon: Icon(Icons.space_dashboard),
        label: 'Home',
      ),
      const NavigationDestination(icon: Icon(Icons.search), label: 'Explore'),
      const NavigationDestination(
        icon: Icon(Icons.inventory_2_outlined),
        label: 'My reports',
      ),
      const NavigationDestination(
        icon: Icon(Icons.inbox_outlined),
        label: 'Requests',
      ),
      NavigationDestination(
        icon: Badge(
          isLabelVisible: _unread > 0,
          label: Text(_unread > 99 ? '99+' : '$_unread'),
          child: const Icon(Icons.notifications_none),
        ),
        label: 'Alerts',
      ),
      const NavigationDestination(
        icon: Icon(Icons.person_outline),
        label: 'Profile',
      ),
      if (_isAdmin)
        const NavigationDestination(
          icon: Icon(Icons.admin_panel_settings_outlined),
          label: 'Admin',
        ),
    ];
    final currentIndex = _tab.clamp(0, destinations.length - 1);
    return ApiImageProvider(
      loadPhoto: widget.api.getBytes,
      child: Scaffold(
        appBar: AppBar(
          title: Row(
            children: [
              Container(
                width: 35,
                height: 35,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: _green,
                  borderRadius: BorderRadius.circular(11),
                ),
                child: const Text(
                  'c.',
                  style: TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w900,
                    fontSize: 20,
                  ),
                ),
              ),
              const SizedBox(width: 9),
              const Text(
                'campusfind',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
            ],
          ),
          actions: [
            IconButton(
              tooltip: 'Refresh',
              onPressed: _loading ? null : _loadData,
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        body: _loading && _items.isEmpty
            ? const Center(child: CircularProgressIndicator())
            : _loadError != null && _items.isEmpty
            ? _ErrorState(message: _loadError!, onRetry: _loadData)
            : _buildTab(currentIndex),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: () => _showReportForm(),
          icon: const Icon(Icons.add),
          label: const Text('Report item'),
        ),
        bottomNavigationBar: NavigationBar(
          selectedIndex: currentIndex,
          onDestinationSelected: (index) => setState(() => _tab = index),
          destinations: destinations,
        ),
      ),
    );
  }

  Widget _buildTab(int index) {
    switch (index) {
      case 0:
        return _dashboardTab();
      case 1:
        return _browseTab();
      case 2:
        return _myReportsTab();
      case 3:
        return _requestsTab();
      case 4:
        return _notificationsTab();
      case 5:
        return _profileTab();
      case 6:
        return _adminTab();
      default:
        return _dashboardTab();
    }
  }

  Widget _dashboardTab() {
    final lost = _items.where((item) => item.type == 'Lost').length;
    final found = _items.where((item) => item.type == 'Found').length;
    final claimed = _items.where((item) => item.isClaimed).length;
    final firstName = (widget.student['name'] as String? ?? 'Student')
        .trim()
        .split(RegExp(r'\s+'))
        .first;
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(18, 12, 18, 100),
        children: [
          Text('YOUR STUDENT DASHBOARD', style: _eyebrowStyle),
          const SizedBox(height: 7),
          Text(
            'Welcome back, $firstName.',
            style: const TextStyle(
              fontSize: 26,
              color: _ink,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 5),
          const Text(
            'Here’s what’s happening across campus today.',
            style: TextStyle(color: Colors.black54),
          ),
          const SizedBox(height: 20),
          Row(
            children: [
              Expanded(
                child: _StatCard(
                  label: 'Lost',
                  count: lost,
                  icon: Icons.search,
                  color: const Color(0xFFFFEEE4),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _StatCard(
                  label: 'Found',
                  count: found,
                  icon: Icons.volunteer_activism_outlined,
                  color: const Color(0xFFE7F1E5),
                ),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _StatCard(
                  label: 'Claimed',
                  count: claimed,
                  icon: Icons.check_circle_outline,
                  color: const Color(0xFFEAEAF4),
                ),
              ),
            ],
          ),
          const SizedBox(height: 25),
          _SectionHeading(
            title: 'Recent campus items',
            action: 'Explore',
            onAction: () => setState(() => _tab = 1),
          ),
          const SizedBox(height: 10),
          if (_items.isEmpty)
            const _EmptyState(
              title: 'Nothing posted yet',
              message: 'Your campus listings will show here.',
            ),
          ..._items
              .take(4)
              .map(
                (item) => Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _CompactItem(item: item, onTap: () => _openItem(item)),
                ),
              ),
          const SizedBox(height: 16),
          _SectionHeading(title: 'Quick actions'),
          const SizedBox(height: 10),
          _ActionTile(
            icon: Icons.search,
            title: 'Browse all items',
            subtitle: 'Search campus listings',
            onTap: () => setState(() => _tab = 1),
          ),
          _ActionTile(
            icon: Icons.add_circle_outline,
            title: 'Report something lost',
            subtitle: 'Tell your community what to look for',
            onTap: () => _showReportForm(type: 'Lost'),
          ),
          _ActionTile(
            icon: Icons.volunteer_activism_outlined,
            title: 'Report something found',
            subtitle: 'Help return an item to its owner',
            onTap: () => _showReportForm(type: 'Found'),
          ),
        ],
      ),
    );
  }

  Widget _browseTab() {
    final results = _filteredItems;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 5),
          child: Column(
            children: [
              TextField(
                decoration: InputDecoration(
                  hintText: 'Search by item, category, or location',
                  prefixIcon: const Icon(Icons.search),
                  suffixIcon: _query.isEmpty
                      ? null
                      : IconButton(
                          onPressed: () => setState(() => _query = ''),
                          icon: const Icon(Icons.close),
                        ),
                ),
                onChanged: (value) => setState(() => _query = value),
              ),
              const SizedBox(height: 10),
              SizedBox(
                height: 42,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  children: _categories.map((category) {
                    final selected = category == _category;
                    return Padding(
                      padding: const EdgeInsets.only(right: 7),
                      child: ChoiceChip(
                        label: Text(category),
                        selected: selected,
                        onSelected: (_) => setState(() => _category = category),
                      ),
                    );
                  }).toList(),
                ),
              ),
              Row(
                children: [
                  SegmentedButton<String>(
                    segments: const [
                      ButtonSegment(value: 'All', label: Text('All')),
                      ButtonSegment(value: 'Lost', label: Text('Lost')),
                      ButtonSegment(value: 'Found', label: Text('Found')),
                    ],
                    selected: {_type},
                    onSelectionChanged: (value) =>
                        setState(() => _type = value.first),
                    showSelectedIcon: false,
                    style: const ButtonStyle(
                      visualDensity: VisualDensity.compact,
                      textStyle: WidgetStatePropertyAll(
                        TextStyle(fontSize: 12),
                      ),
                    ),
                  ),
                  const Spacer(),
                  TextButton.icon(
                    onPressed: () =>
                        setState(() => _newestFirst = !_newestFirst),
                    icon: const Icon(Icons.swap_vert, size: 18),
                    label: Text(_newestFirst ? 'Newest' : 'Oldest'),
                  ),
                ],
              ),
            ],
          ),
        ),
        Expanded(
          child: results.isEmpty
              ? const _EmptyState(
                  title: 'No matching items',
                  message: 'Try another search or clear some filters.',
                )
              : LayoutBuilder(
                  builder: (context, constraints) {
                    final columns = constraints.maxWidth > 680 ? 3 : 2;
                    return GridView.builder(
                      padding: const EdgeInsets.fromLTRB(14, 4, 14, 105),
                      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: columns,
                        childAspectRatio: .78,
                        crossAxisSpacing: 10,
                        mainAxisSpacing: 10,
                      ),
                      itemCount: results.length,
                      itemBuilder: (context, index) => ItemCard(
                        item: results[index],
                        onTap: () => _openItem(results[index]),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _myReportsTab() {
    final lost = _myReports.where((item) => item.type == 'Lost').toList();
    final found = _myReports.where((item) => item.type == 'Found').toList();
    return ListView(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 100),
      children: [
        const Text(
          'Your reports',
          style: TextStyle(
            fontSize: 25,
            fontWeight: FontWeight.w800,
            color: _ink,
          ),
        ),
        const SizedBox(height: 4),
        const Text('Lost and found items you have submitted.'),
        const SizedBox(height: 20),
        _SectionHeading(
          title: 'Lost items (${lost.length})',
          action: 'Report lost',
          onAction: () => _showReportForm(type: 'Lost'),
        ),
        const SizedBox(height: 8),
        if (lost.isEmpty)
          const _EmptyState(
            title: 'No lost reports',
            message: 'Your lost-item reports will be listed here.',
          ),
        ...lost.map(
          (item) => Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: _CompactItem(item: item, onTap: () => _openItem(item)),
          ),
        ),
        const SizedBox(height: 16),
        _SectionHeading(
          title: 'Found items (${found.length})',
          action: 'Report found',
          onAction: () => _showReportForm(type: 'Found'),
        ),
        const SizedBox(height: 8),
        if (found.isEmpty)
          const _EmptyState(
            title: 'No found reports',
            message: 'Items you find can help another student.',
          ),
        ...found.map(
          (item) => Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: _CompactItem(item: item, onTap: () => _openItem(item)),
          ),
        ),
      ],
    );
  }

  Widget _requestsTab() {
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 100),
        children: [
          const Text(
            'Requests',
            style: TextStyle(
              fontSize: 25,
              fontWeight: FontWeight.w800,
              color: _ink,
            ),
          ),
          const SizedBox(height: 18),
          _SectionHeading(title: 'Claim requests'),
          const SizedBox(height: 8),
          if (_claims.isEmpty)
            const _EmptyState(
              title: 'No claim requests',
              message: 'Requests about found items will appear here.',
            ),
          ..._claims.map(_claimCard),
          const SizedBox(height: 22),
          _SectionHeading(title: 'Private contact requests'),
          const SizedBox(height: 8),
          if (_contacts.isEmpty)
            const _EmptyState(
              title: 'No contact requests',
              message: 'Private conversations appear after a request.',
            ),
          ..._contacts.map(_contactCard),
        ],
      ),
    );
  }

  Widget _claimCard(Map<String, dynamic> claim) {
    final pending = claim['status'] == 'Pending';
    final canDecide = claim['canDecide'] == true && pending;
    return Card(
      elevation: 0,
      margin: const EdgeInsets.only(bottom: 10),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(17),
        side: const BorderSide(color: Color(0xFFE7EAE2)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(15),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    claim['itemName'] as String? ?? 'Found item',
                    style: const TextStyle(
                      color: _ink,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                _StatusPill(status: claim['status'] as String? ?? 'Pending'),
              ],
            ),
            const SizedBox(height: 9),
            Text(
              claim['isMyRequest'] == true
                  ? 'Reporter: ${claim['reporterName'] ?? 'Student'}'
                  : 'Requested by: ${claim['requesterName'] ?? 'Student'}',
            ),
            const SizedBox(height: 7),
            Text(claim['message'] as String? ?? ''),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              children: [
                TextButton(
                  onPressed: () => _openByReportId(claim['reportId']),
                  child: const Text('View item'),
                ),
                if (canDecide) ...[
                  OutlinedButton(
                    onPressed: () => _decideClaim(claim, 'Rejected'),
                    child: const Text('Reject'),
                  ),
                  FilledButton(
                    onPressed: () => _decideClaim(claim, 'Approved'),
                    child: const Text('Approve'),
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _contactCard(Map<String, dynamic> contact) {
    final pending = contact['status'] == 'Pending';
    final canDecide = contact['canDecide'] == true && pending;
    final accepted = contact['status'] == 'Accepted';
    return Card(
      elevation: 0,
      margin: const EdgeInsets.only(bottom: 10),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(17),
        side: const BorderSide(color: Color(0xFFE7EAE2)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(15),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    contact['itemName'] as String? ?? 'Item',
                    style: const TextStyle(
                      color: _ink,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                _StatusPill(status: contact['status'] as String? ?? 'Pending'),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              contact['isOutgoing'] == true
                  ? 'Reporter: ${contact['recipientName'] ?? 'Student'}'
                  : 'Requested by: ${contact['requesterName'] ?? 'Student'}',
            ),
            if (pending) ...[
              const SizedBox(height: 7),
              Text('“${contact['message'] ?? ''}”'),
            ],
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              children: [
                TextButton(
                  onPressed: () => _openByReportId(contact['reportId']),
                  child: const Text('View item'),
                ),
                if (canDecide) ...[
                  OutlinedButton(
                    onPressed: () => _decideContact(contact, 'Declined'),
                    child: const Text('Decline'),
                  ),
                  FilledButton(
                    onPressed: () => _decideContact(contact, 'Accepted'),
                    child: const Text('Accept'),
                  ),
                ],
                if (accepted)
                  FilledButton.tonalIcon(
                    onPressed: () => _openChat(contact),
                    icon: const Icon(Icons.chat_bubble_outline, size: 18),
                    label: const Text('Open private chat'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _openByReportId(dynamic id) async {
    if (id == null) return;
    final reportId = id.toString();
    final item =
        _items.where((entry) => entry.id == reportId).firstOrNull ??
        _myReports.where((entry) => entry.id == reportId).firstOrNull;
    if (item != null) await _openItem(item);
  }

  Widget _notificationsTab() {
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 100),
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Notifications',
                  style: TextStyle(
                    fontSize: 25,
                    fontWeight: FontWeight.w800,
                    color: _ink,
                  ),
                ),
              ),
              if (_unread > 0)
                TextButton(
                  onPressed: _markAllRead,
                  child: const Text('Mark all read'),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (_notifications.isEmpty)
            const _EmptyState(
              title: 'You’re all caught up',
              message: 'Claim updates and possible item matches show here.',
            ),
          ..._notifications.map((notification) {
            final read = notification['readAt'] != null;
            return Card(
              elevation: 0,
              color: read ? Colors.white : const Color(0xFFEDF4EA),
              margin: const EdgeInsets.only(bottom: 9),
              child: ListTile(
                leading: CircleAvatar(
                  backgroundColor: const Color(0xFFDCEBDD),
                  child: Icon(
                    notification['type'] == 'PossibleMatch'
                        ? Icons.search
                        : notification['type'] == 'ClaimApproved'
                        ? Icons.check
                        : Icons.notifications_active_outlined,
                    color: _green,
                  ),
                ),
                title: Text(
                  notification['title'] as String? ?? 'Update',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                subtitle: Text(
                  notification['message'] as String? ?? '',
                  maxLines: 3,
                  overflow: TextOverflow.ellipsis,
                ),
                trailing: read
                    ? null
                    : const Icon(Icons.circle, size: 9, color: _green),
                onTap: () async {
                  if (!read) await _markNotification(notification);
                  final reportId = notification['reportId'];
                  if (reportId != null) await _openByReportId(reportId);
                },
              ),
            );
          }),
        ],
      ),
    );
  }

  Widget _profileTab() {
    return ListView(
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 100),
      children: [
        const Text(
          'Student profile',
          style: TextStyle(
            fontSize: 25,
            fontWeight: FontWeight.w800,
            color: _ink,
          ),
        ),
        const SizedBox(height: 14),
        Card(
          elevation: 0,
          child: Padding(
            padding: const EdgeInsets.all(19),
            child: Column(
              children: [
                CircleAvatar(
                  radius: 34,
                  backgroundColor: const Color(0xFFE6EFE3),
                  child: Text(
                    _initials(widget.student['name'] as String? ?? 'Student'),
                    style: const TextStyle(
                      color: _green,
                      fontWeight: FontWeight.w800,
                      fontSize: 22,
                    ),
                  ),
                ),
                const SizedBox(height: 15),
                _ProfileField(
                  label: 'Student name',
                  value: widget.student['name'],
                ),
                _ProfileField(
                  label: 'College email',
                  value: widget.student['email'],
                ),
                _ProfileField(
                  label: 'Student ID',
                  value: widget.student['studentId'],
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: _editProfile,
                    icon: const Icon(Icons.edit_outlined),
                    label: const Text('Edit profile'),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        const Text(
          'Email addresses and phone numbers are not shown to other students. Contact is handled through private in-app requests.',
          style: TextStyle(color: Colors.black54),
        ),
        const SizedBox(height: 18),
        OutlinedButton.icon(
          onPressed: widget.onLogout,
          icon: const Icon(Icons.logout),
          label: const Text('Sign out'),
        ),
      ],
    );
  }

  Widget _adminTab() {
    final data = _adminData;
    if (!_isAdmin) {
      return const _EmptyState(
        title: 'Administrator access required',
        message: 'This section is restricted to authorized administrators.',
      );
    }
    if (data == null) {
      return _ErrorState(
        message: _loadError ?? 'Administrator data is not available.',
        onRetry: _loadData,
      );
    }
    final stats = data['statistics'] as Map<String, dynamic>? ?? {};
    final reports = _maps(data['reports']);
    final students = _maps(data['students']);
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 100),
        children: [
          const Text(
            'Administration',
            style: TextStyle(
              fontSize: 25,
              fontWeight: FontWeight.w800,
              color: _ink,
            ),
          ),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _SmallStat(label: 'Reports', value: stats['reports']),
              _SmallStat(label: 'Lost', value: stats['lostReports']),
              _SmallStat(label: 'Found', value: stats['foundReports']),
              _SmallStat(
                label: 'Claims waiting',
                value: stats['pendingClaims'],
              ),
              _SmallStat(label: 'Students', value: stats['students']),
            ],
          ),
          const SizedBox(height: 18),
          const _SectionHeading(title: 'Moderate reports'),
          ...reports.map(
            (report) => Card(
              elevation: 0,
              margin: const EdgeInsets.only(top: 8),
              child: Padding(
                padding: const EdgeInsets.all(13),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      report['itemName'] as String? ?? 'Report',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${report['studentName'] ?? 'Student'} · ${report['category']} · ${report['location']}',
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 7,
                      children: [
                        TextButton(
                          onPressed: () => _openByReportId(report['id']),
                          child: const Text('View'),
                        ),
                        OutlinedButton(
                          onPressed: () => _adminModerate(
                            report,
                            report['moderationStatus'] == 'Approved'
                                ? 'Rejected'
                                : 'Approved',
                          ),
                          child: Text(
                            report['moderationStatus'] == 'Approved'
                                ? 'Reject'
                                : 'Approve',
                          ),
                        ),
                        TextButton(
                          onPressed: () => _adminDelete(report),
                          child: const Text('Delete'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 18),
          const _SectionHeading(title: 'Student accounts'),
          ...students.map(
            (student) => Card(
              elevation: 0,
              margin: const EdgeInsets.only(top: 8),
              child: ListTile(
                title: Text(student['name'] as String? ?? 'Student'),
                subtitle: Text(student['email'] as String? ?? ''),
                trailing: student['isAdmin'] == true
                    ? const Chip(label: Text('Admin'))
                    : TextButton(
                        onPressed: () => _adminStudent(student),
                        child: Text(
                          student['accountStatus'] == 'Active'
                              ? 'Disable'
                              : 'Activate',
                        ),
                      ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  String _initials(String name) => name
      .trim()
      .split(RegExp(r'\s+'))
      .where((part) => part.isNotEmpty)
      .take(2)
      .map((part) => part[0].toUpperCase())
      .join();
}

final _eyebrowStyle = const TextStyle(
  color: _green,
  fontSize: 10,
  letterSpacing: 1.3,
  fontWeight: FontWeight.w800,
);

class _ReportForm extends StatefulWidget {
  const _ReportForm({required this.api, required this.initialType});
  final ApiClient api;
  final String initialType;

  @override
  State<_ReportForm> createState() => _ReportFormState();
}

class _ReportFormState extends State<_ReportForm> {
  final _key = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _description = TextEditingController();
  final _location = TextEditingController();
  final _picker = ImagePicker();
  late String _type;
  String _category = 'Accessories';
  DateTime _date = DateTime.now();
  TimeOfDay _time = TimeOfDay.now();
  XFile? _photo;
  Uint8List? _photoBytes;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _type = widget.initialType;
  }

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _location.dispose();
    super.dispose();
  }

  Future<void> _pickPhoto() async {
    final file = await _picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 1600,
      imageQuality: 85,
    );
    if (file == null) return;
    if (![
      'jpg',
      'jpeg',
      'png',
      'webp',
    ].contains(file.name.split('.').last.toLowerCase())) {
      setState(() => _error = 'Choose a JPG, PNG, or WebP image.');
      return;
    }
    final bytes = await file.readAsBytes();
    if (bytes.length > 5 * 1024 * 1024) {
      setState(() => _error = 'Photos must be 5 MB or smaller.');
      return;
    }
    setState(() {
      _photo = file;
      _photoBytes = bytes;
      _error = null;
    });
  }

  String _formatDate(DateTime date) =>
      '${date.year.toString().padLeft(4, '0')}-${date.month.toString().padLeft(2, '0')}-${date.day.toString().padLeft(2, '0')}';

  Future<void> _submit() async {
    if (!_key.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.createReport(
        {
          'itemName': _name.text.trim(),
          'category': _category,
          'type': _type,
          'description': _description.text.trim(),
          'itemDate': _formatDate(_date),
          'itemTime': _type == 'Lost'
              ? '${_time.hour.toString().padLeft(2, '0')}:${_time.minute.toString().padLeft(2, '0')}'
              : '',
          'location': _location.text.trim(),
        },
        photoBytes: _photoBytes,
        photoName: _photo?.name,
      );
      if (mounted) Navigator.pop(context, true);
    } catch (error) {
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String? _validate(String? value, String field, int min, int max) {
    final length = value?.trim().length ?? 0;
    return length < min || length > max
        ? '$field must be $min–$max characters.'
        : null;
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        15,
        20,
        MediaQuery.viewInsetsOf(context).bottom + 18,
      ),
      child: SingleChildScrollView(
        child: Form(
          key: _key,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 42,
                  height: 4,
                  decoration: BoxDecoration(
                    color: Colors.black26,
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
              ),
              const SizedBox(height: 17),
              Text(
                'Report an item',
                style: Theme.of(context).textTheme.headlineSmall
                    ?.copyWith(color: _ink, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 14),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'Lost', label: Text('Lost')),
                  ButtonSegment(value: 'Found', label: Text('Found')),
                ],
                selected: {_type},
                onSelectionChanged: (value) =>
                    setState(() => _type = value.first),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _name,
                maxLength: 70,
                decoration: const InputDecoration(labelText: 'Item name'),
                validator: (value) => _validate(value, 'Item name', 2, 70),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: _category,
                decoration: const InputDecoration(labelText: 'Category'),
                items: _categories
                    .skip(1)
                    .map(
                      (value) =>
                          DropdownMenuItem(value: value, child: Text(value)),
                    )
                    .toList(),
                onChanged: (value) =>
                    setState(() => _category = value ?? _category),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _description,
                maxLength: 1000,
                minLines: 2,
                maxLines: 4,
                decoration: const InputDecoration(labelText: 'Description'),
                validator: (value) => _validate(value, 'Description', 5, 1000),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _location,
                maxLength: 120,
                decoration: const InputDecoration(labelText: 'Campus location'),
                validator: (value) => _validate(value, 'Location', 2, 120),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () async {
                        final date = await showDatePicker(
                          context: context,
                          initialDate: _date,
                          firstDate: DateTime(2010),
                          lastDate: DateTime.now().add(const Duration(days: 1)),
                        );
                        if (date != null) setState(() => _date = date);
                      },
                      icon: const Icon(Icons.calendar_today_outlined),
                      label: Text(_formatDate(_date)),
                    ),
                  ),
                  if (_type == 'Lost') ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          final time = await showTimePicker(
                            context: context,
                            initialTime: _time,
                          );
                          if (time != null) setState(() => _time = time);
                        },
                        icon: const Icon(Icons.schedule),
                        label: Text(_time.format(context)),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _pickPhoto,
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(
                  _photo?.name ?? 'Add photo (JPG, PNG, WebP · 5 MB max)',
                ),
              ),
              if (_photoBytes != null) ...[
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: Image.memory(
                    _photoBytes!,
                    height: 150,
                    fit: BoxFit.cover,
                  ),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 10),
                Text(_error!, style: const TextStyle(color: Color(0xFFAA3328))),
              ],
              const SizedBox(height: 14),
              FilledButton(
                onPressed: _busy ? null : _submit,
                child: Padding(
                  padding: const EdgeInsets.all(11),
                  child: _busy
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : Text('Submit $_type item report'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ItemDetails extends StatelessWidget {
  const _ItemDetails({
    required this.item,
    required this.student,
    required this.claims,
    required this.contacts,
    required this.onClaim,
    required this.onContact,
    required this.onReportFound,
    required this.onRefresh,
    required this.onMessage,
    required this.onOpenChat,
  });

  final CampusItem item;
  final Map<String, dynamic> student;
  final List<Map<String, dynamic>> claims;
  final List<Map<String, dynamic>> contacts;
  final Future<void> Function() onClaim;
  final Future<void> Function() onContact;
  final Future<void> Function() onReportFound;
  final Future<void> Function() onRefresh;
  final ValueChanged<String> onMessage;
  final Future<void> Function(Map<String, dynamic>) onOpenChat;

  @override
  Widget build(BuildContext context) {
    final isMine = item.isOwn;
    final existingClaim = claims
        .where(
          (claim) =>
              claim['reportId'].toString() == item.id &&
              claim['isMyRequest'] == true,
        )
        .firstOrNull;
    final existingContact = contacts
        .where(
          (contact) =>
              contact['reportId'].toString() == item.id &&
              contact['isOutgoing'] == true,
        )
        .firstOrNull;
    final pendingClaimCount = claims
        .where(
          (claim) =>
              claim['reportId'].toString() == item.id &&
              claim['canDecide'] == true &&
              claim['status'] == 'Pending',
        )
        .length;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        18,
        16,
        18,
        MediaQuery.viewInsetsOf(context).bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 42,
                height: 4,
                decoration: BoxDecoration(
                  color: Colors.black26,
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
            ),
            const SizedBox(height: 16),
            ClipRRect(
              borderRadius: BorderRadius.circular(20),
              child: Container(
                height: 210,
                width: double.infinity,
                color: const Color(0xFFEAF0E6),
                child: item.photoUrl == null
                    ? const Icon(
                        Icons.inventory_2_outlined,
                        color: _green,
                        size: 76,
                      )
                    : _PrivatePhoto(path: item.photoUrl!),
              ),
            ),
            const SizedBox(height: 14),
            Text(item.category.toUpperCase(), style: _eyebrowStyle),
            const SizedBox(height: 5),
            Text(
              item.name,
              style: const TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.w800,
                color: _ink,
              ),
            ),
            const SizedBox(height: 8),
            _StatusPill(
              status: item.isClaimed
                  ? 'Claimed'
                  : item.type == 'Found'
                  ? 'Open for claims'
                  : 'Lost item',
            ),
            const SizedBox(height: 13),
            Text(item.description),
            const SizedBox(height: 14),
            _DetailRow(icon: Icons.place_outlined, text: item.location),
            _DetailRow(
              icon: Icons.calendar_today_outlined,
              text: '${item.date}${item.time == null ? '' : ' · ${item.time}'}',
            ),
            if (item.studentName != null)
              _DetailRow(
                icon: Icons.person_outline,
                text: 'Reported by ${item.studentName}',
              ),
            const SizedBox(height: 14),
            if (item.isClaimed)
              const Text('This item has been claimed.')
            else if (item.type == 'Found' && isMine)
              Text(
                pendingClaimCount > 0
                    ? '$pendingClaimCount claim request(s) waiting for your review.'
                    : 'Your found-item report is open.',
              )
            else if (item.type == 'Found' && !isMine)
              if (existingClaim?['status'] == 'Pending')
                const Text('Your claim request is pending review.')
              else if (existingClaim?['status'] == 'Approved')
                const Text('Your claim request was approved.')
              else
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () async {
                      await onClaim();
                      if (context.mounted) Navigator.pop(context);
                    },
                    icon: const Icon(Icons.assignment_turned_in_outlined),
                    label: Text(
                      existingClaim == null
                          ? 'Request to claim'
                          : 'Send a new claim request',
                    ),
                  ),
                )
            else
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: () async {
                    await onReportFound();
                    if (context.mounted) Navigator.pop(context);
                  },
                  icon: const Icon(Icons.add_circle_outline),
                  label: const Text('I found this item'),
                ),
              ),
            const SizedBox(height: 8),
            if (!isMine &&
                !item.isClaimed &&
                existingContact?['status'] != 'Accepted')
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: existingContact?['status'] == 'Pending'
                      ? null
                      : () async {
                          await onContact();
                          if (context.mounted) Navigator.pop(context);
                        },
                  icon: const Icon(Icons.lock_outline),
                  label: Text(
                    existingContact?['status'] == 'Pending'
                        ? 'Contact request pending'
                        : 'Contact reporter privately',
                  ),
                ),
              ),
            if (existingContact != null &&
                existingContact['status'] == 'Accepted')
              SizedBox(
                width: double.infinity,
                child: FilledButton.tonalIcon(
                  onPressed: () async {
                    await onOpenChat(existingContact);
                  },
                  icon: const Icon(Icons.chat_outlined),
                  label: const Text('Open private conversation'),
                ),
              ),
            if (item.isClaimed || isMine) const SizedBox(height: 4),
            Text(
              'Private contact keeps personal email addresses and phone numbers hidden.',
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: Colors.black54, height: 1.4),
            ),
            TextButton(
              onPressed: () async {
                await onRefresh();
                onMessage('Item details refreshed.');
              },
              child: const Text('Refresh item status'),
            ),
          ],
        ),
      ),
    );
  }
}

class _PrivatePhoto extends StatelessWidget {
  const _PrivatePhoto({required this.path});
  final String path;

  @override
  Widget build(BuildContext context) {
    final loader = ApiImageProvider.of(context);
    return FutureBuilder(
      future: loader(path),
      builder: (context, snapshot) => snapshot.hasData
          ? Image.memory(snapshot.data!, fit: BoxFit.cover)
          : const Center(child: CircularProgressIndicator()),
    );
  }
}

class _ChatSheet extends StatefulWidget {
  const _ChatSheet({required this.api, required this.contact});
  final ApiClient api;
  final Map<String, dynamic> contact;

  @override
  State<_ChatSheet> createState() => _ChatSheetState();
}

class _ChatSheetState extends State<_ChatSheet> {
  final _controller = TextEditingController();
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  bool _sending = false;
  String? _error;
  Timer? _refreshTimer;

  @override
  void initState() {
    super.initState();
    _load();
    _refreshTimer = Timer.periodic(const Duration(seconds: 8), (_) => _load());
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final response = await widget.api.getJson(
        '/api/contacts/${widget.contact['id']}/messages',
      );
      if (mounted) {
        setState(() {
          _messages = (response['messages'] as List? ?? [])
              .whereType<Map<String, dynamic>>()
              .toList();
          _loading = false;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = error.toString();
        });
      }
    }
  }

  Future<void> _send() async {
    final message = _controller.text.trim();
    if (message.isEmpty || message.length > 1000) return;
    setState(() => _sending = true);
    try {
      final result = await widget.api.postJson(
        '/api/contacts/${widget.contact['id']}/messages',
        {'message': message},
      );
      final saved = result['message'];
      if (saved is Map<String, dynamic>) {
        setState(() => _messages = [..._messages, saved]);
      }
      _controller.clear();
    } catch (error) {
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(
        16,
        16,
        16,
        MediaQuery.viewInsetsOf(context).bottom + 16,
      ),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * .72,
        child: Column(
          children: [
            Text(
              'Private conversation · ${widget.contact['itemName'] ?? 'Item'}',
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17),
            ),
            const SizedBox(height: 10),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : ListView(
                      children: [
                        if (_error != null)
                          Text(
                            _error!,
                            style: const TextStyle(color: Colors.red),
                          ),
                        ..._messages.map((message) {
                          final mine = message['isMine'] == true;
                          return Align(
                            alignment: mine
                                ? Alignment.centerRight
                                : Alignment.centerLeft,
                            child: Container(
                              constraints: const BoxConstraints(maxWidth: 300),
                              margin: const EdgeInsets.symmetric(vertical: 5),
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: mine
                                    ? const Color(0xFFE5EFE3)
                                    : Colors.white,
                                borderRadius: BorderRadius.circular(15),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    mine
                                        ? 'You'
                                        : message['senderName'] as String? ??
                                              'Student',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 12,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(message['message'] as String? ?? ''),
                                ],
                              ),
                            ),
                          );
                        }),
                      ],
                    ),
            ),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _controller,
                    maxLength: 1000,
                    minLines: 1,
                    maxLines: 3,
                    decoration: const InputDecoration(
                      hintText: 'Write a private message',
                    ),
                  ),
                ),
                const SizedBox(width: 7),
                IconButton.filled(
                  onPressed: _sending ? null : _send,
                  icon: const Icon(Icons.send),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

extension on _HomeScreenState {
  Future<void> _openChat(Map<String, dynamic> contact) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => _ChatSheet(api: widget.api, contact: contact),
    );
  }
}

class _ProfileField extends StatelessWidget {
  const _ProfileField({required this.label, required this.value});
  final String label;
  final dynamic value;

  @override
  Widget build(BuildContext context) => ListTile(
    contentPadding: EdgeInsets.zero,
    title: Text(
      label,
      style: const TextStyle(color: Colors.black54, fontSize: 12),
    ),
    subtitle: Text(
      value as String? ?? '—',
      style: const TextStyle(
        color: _ink,
        fontSize: 15,
        fontWeight: FontWeight.w600,
      ),
    ),
  );
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Row(
      children: [
        Icon(icon, size: 18, color: _green),
        const SizedBox(width: 8),
        Expanded(child: Text(text)),
      ],
    ),
  );
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    final positive =
        status == 'Approved' ||
        status == 'Accepted' ||
        status == 'Open for claims';
    final negative = status == 'Rejected' || status == 'Declined';
    final color = positive
        ? _green
        : negative
        ? const Color(0xFFA44235)
        : const Color(0xFF8A6425);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: color.withValues(alpha: .1),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Text(
        status,
        style: TextStyle(
          color: color,
          fontSize: 11,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.count,
    required this.icon,
    required this.color,
  });
  final String label;
  final int count;
  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(17),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: _green, size: 19),
        const SizedBox(height: 8),
        Text(
          '$count',
          style: const TextStyle(
            fontSize: 23,
            color: _ink,
            fontWeight: FontWeight.w800,
          ),
        ),
        Text(
          label,
          style: const TextStyle(color: _ink, fontWeight: FontWeight.w600),
        ),
      ],
    ),
  );
}

class _SectionHeading extends StatelessWidget {
  const _SectionHeading({required this.title, this.action, this.onAction});
  final String title;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: Text(
          title,
          style: const TextStyle(
            color: _ink,
            fontSize: 17,
            fontWeight: FontWeight.w800,
          ),
        ),
      ),
      if (action != null) TextButton(onPressed: onAction, child: Text(action!)),
    ],
  );
}

class _CompactItem extends StatelessWidget {
  const _CompactItem({required this.item, required this.onTap});
  final CampusItem item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Card(
    elevation: 0,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(16),
      side: const BorderSide(color: Color(0xFFE7EAE2)),
    ),
    child: ListTile(
      onTap: onTap,
      leading: CircleAvatar(
        backgroundColor: const Color(0xFFEAF0E6),
        child: Icon(
          item.type == 'Found'
              ? Icons.volunteer_activism_outlined
              : Icons.search,
          color: _green,
        ),
      ),
      title: Text(
        item.name,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontWeight: FontWeight.w700),
      ),
      subtitle: Text(
        '${item.type} · ${item.location}',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: const Icon(Icons.chevron_right),
    ),
  );
}

class _ActionTile extends StatelessWidget {
  const _ActionTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Card(
    elevation: 0,
    child: ListTile(
      onTap: onTap,
      leading: CircleAvatar(
        backgroundColor: const Color(0xFFEAF0E6),
        child: Icon(icon, color: _green),
      ),
      title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
      subtitle: Text(subtitle),
      trailing: const Icon(Icons.arrow_forward_ios, size: 15),
    ),
  );
}

class _SmallStat extends StatelessWidget {
  const _SmallStat({required this.label, required this.value});
  final String label;
  final dynamic value;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(13),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '${value ?? 0}',
          style: const TextStyle(
            fontSize: 21,
            fontWeight: FontWeight.w800,
            color: _green,
          ),
        ),
        Text(label, style: const TextStyle(fontSize: 11)),
      ],
    ),
  );
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.title, required this.message});
  final String title;
  final String message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 25, horizontal: 12),
    child: Column(
      children: [
        const Icon(Icons.inbox_outlined, size: 38, color: _green),
        const SizedBox(height: 8),
        Text(
          title,
          style: const TextStyle(fontWeight: FontWeight.w700, color: _ink),
        ),
        const SizedBox(height: 4),
        Text(
          message,
          textAlign: TextAlign.center,
          style: const TextStyle(color: Colors.black54),
        ),
      ],
    ),
  );
}

class _ErrorState extends StatelessWidget {
  const _ErrorState({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(25),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.cloud_off_outlined, size: 40, color: _green),
          const SizedBox(height: 10),
          const Text(
            'Could not load Campus Find',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 7),
          Text(message, textAlign: TextAlign.center),
          const SizedBox(height: 13),
          FilledButton(onPressed: onRetry, child: const Text('Try again')),
        ],
      ),
    ),
  );
}

extension _FirstOrNull<T> on Iterable<T> {
  T? get firstOrNull => isEmpty ? null : first;
}
