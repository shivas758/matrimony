import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../models/master_data.dart';
import '../../../services/admin_service.dart';
import '../../../services/api_client.dart';
import '../../../state/masters_state.dart';
import '../../strings.dart';
import '../../theme.dart';
import '../../widgets/common.dart';
import '../../widgets/searchable_lists.dart';

/// The `sort_order` changes that put [ordered] in this order: the row at
/// position i gets i + 1; rows already there are left alone. Public for tests.
Map<int, int> sortOrderChanges(List<ProfessionGroup> ordered) => {
      for (var i = 0; i < ordered.length; i++)
        if (ordered[i].sortOrder != i + 1) ordered[i].id: i + 1,
    };

/// Editor for the master lists. Seed data is only a starting point — the admin
/// grows these over time (SPEC §2). Subcastes belong to a community, so adding
/// one asks which community first; professions sit under a heading, so adding
/// or editing one asks for its heading (SPEC §9.25 B).
class AdminMastersScreen extends StatefulWidget {
  const AdminMastersScreen({super.key});

  @override
  State<AdminMastersScreen> createState() => _AdminMastersScreenState();
}

class _AdminMastersScreenState extends State<AdminMastersScreen> {
  static const _tables = [
    (key: 'communities', label: S.community),
    (key: 'subcastes', label: S.subcaste),
    (key: 'educations', label: S.education),
    (key: 'profession_groups', label: S.professionHeadings),
    (key: 'professions', label: S.profession),
    (key: 'marital_statuses', label: S.maritalStatus),
    (key: 'complexions', label: S.complexion),
    (key: 'countries', label: 'NRI countries'),
    (key: 'religions', label: S.religion),
    (key: 'languages', label: 'Languages'),
    (key: 'food_habits', label: S.foodHabit),
    (key: 'nakshatrams', label: S.nakshatram),
    (key: 'zodiac_signs', label: S.rasi),
  ];

  String _table = 'communities';
  MasterData _data = MasterData.empty;
  bool _loading = true;
  String? _error;

  /// The headings in the order just dragged to, shown while it is saved.
  List<ProfessionGroup>? _pendingHeadingOrder;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await context.read<AdminService>().allMasters();
      if (mounted) setState(() => _data = data);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// After any edit, refresh the session-wide cache so forms pick it up.
  Future<void> _reloadEverywhere() async {
    await _load();
    if (mounted) await context.read<MastersState>().load(force: true);
  }

  List<({int id, String label, String name})> get _rows => switch (_table) {
        'subcastes' => [
            for (final s in _data.subcastes)
              (
                id: s.id,
                label: '${_data.communityName(s.communityId) ?? '?'} › ${s.name}',
                name: s.name,
              ),
          ],
        'educations' => _simple(_data.educations),
        'profession_groups' => _simple(_data.professionGroups),
        'professions' => _simple(_data.professions),
        'marital_statuses' => _simple(_data.maritalStatuses),
        'complexions' => _simple(_data.complexions),
        'countries' => _simple(_data.countries),
        'religions' => _simple(_data.religions),
        'languages' => _simple(_data.languages),
        'food_habits' => _simple(_data.foodHabits),
        'nakshatrams' => _simple(_data.nakshatrams),
        'zodiac_signs' => [
            for (final z in _data.zodiacSigns) (id: z.id, label: z.label, name: z.label),
          ],
        _ => _simple(_data.communities),
      };

  List<({int id, String label, String name})> _simple(List<MasterItem> items) =>
      [for (final i in items) (id: i.id, label: i.name, name: i.name)];

  bool get _isZodiac => _table == 'zodiac_signs';
  bool get _isSubcaste => _table == 'subcastes';
  bool get _isProfession => _table == 'professions';

  /// nakshatrams has no `active` column, and zodiac rows are a fixed pair.
  bool get _supportsDeactivate => !_isZodiac && _table != 'nakshatrams';

  Future<void> _addOrEdit({int? id, String? currentName}) async {
    if (_isProfession) {
      return _editProfession(existing: id == null ? null : _data.professionById(id));
    }
    final name = TextEditingController(text: currentName ?? '');
    final indian = TextEditingController();
    final english = TextEditingController();
    int? communityId = _data.communities.isNotEmpty ? _data.communities.first.id : null;
    final adding = id == null;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setInner) => AlertDialog(
          title: Text(adding ? 'Add to ${_labelFor(_table)}' : 'Rename'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: _isZodiac
                ? [
                    TextField(
                      controller: indian,
                      autofocus: true,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(labelText: 'Indian name (e.g. Mesha)'),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: english,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(labelText: 'English name (e.g. Aries)'),
                    ),
                  ]
                : [
                    if (_isSubcaste && adding) ...[
                      // Searchable once the list is long (SPEC §9.23 E).
                      MasterSelectField(
                        label: S.community,
                        icon: Icons.groups_rounded,
                        allowClear: false,
                        options: masterOptions(_data.communities),
                        value: communityId,
                        onChanged: (v) => setInner(() => communityId = v),
                      ),
                      const SizedBox(height: 12),
                    ],
                    TextField(
                      controller: name,
                      autofocus: true,
                      textCapitalization: TextCapitalization.words,
                      decoration: const InputDecoration(labelText: 'Name'),
                    ),
                  ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text(S.cancel)),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text(S.save)),
          ],
        ),
      ),
    );

    if (ok != true || !mounted) return;

    final body = _isZodiac
        ? <String, dynamic>{'indian_name': indian.text.trim(), 'english_name': english.text.trim()}
        : <String, dynamic>{'name': name.text.trim()};
    if (body.values.any((v) => '$v'.isEmpty)) return;
    if (_isSubcaste && adding) {
      if (communityId == null) {
        showSnack(context, 'Select a community', error: true);
        return;
      }
      body['community_id'] = communityId;
    }
    await _send(adding ? null : id, body);
  }

  /// POST (new row) or PATCH ([id]) [body] to the current table, then reload.
  Future<void> _send(int? id, Map<String, dynamic> body) async {
    try {
      final service = context.read<AdminService>();
      if (id == null) {
        await service.addMaster(_table, body);
      } else {
        await service.updateMaster(_table, id, body);
      }
      if (mounted) {
        showSnack(context, id == null ? 'Added' : 'Updated');
        await _reloadEverywhere();
      }
    } on ApiException catch (e) {
      if (mounted) showSnack(context, e.message, error: true);
    }
  }

  /// Add or edit a profession: its heading is required (SPEC §9.25 B), and
  /// editing can move it under another heading. [groupId] preselects the
  /// heading when adding from a heading's row.
  Future<void> _editProfession({Profession? existing, int? groupId}) async {
    final adding = existing == null;
    final name = TextEditingController(text: existing?.name ?? '');
    final known = {for (final g in _data.professionGroups) g.id};
    final start = existing?.groupId ?? groupId;
    int? heading = known.contains(start) ? start : null;
    final formKey = GlobalKey<FormState>();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setInner) => AlertDialog(
          title: Text(adding ? 'Add to ${S.profession.toLowerCase()}s' : 'Edit profession'),
          content: Form(
            key: formKey,
            autovalidateMode: AutovalidateMode.onUserInteraction,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                MasterSelectField(
                  key: const ValueKey('heading-picker'),
                  label: '${S.professionHeading} *',
                  icon: Icons.folder_outlined,
                  allowClear: false,
                  options: [
                    for (final g in _data.professionGroups)
                      PickerOption(g.id, g.active ? g.name : '${g.name} (hidden)'),
                  ],
                  value: heading,
                  validator: (v) => v == null ? S.chooseHeading : null,
                  onChanged: (v) => setInner(() => heading = v),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: name,
                  autofocus: !adding || heading != null,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(labelText: 'Name'),
                  validator: (v) => (v ?? '').trim().isEmpty ? 'Enter a name' : null,
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text(S.cancel)),
            FilledButton(
              onPressed: () {
                if (formKey.currentState?.validate() ?? false) Navigator.pop(ctx, true);
              },
              child: const Text(S.save),
            ),
          ],
        ),
      ),
    );
    if (ok != true || !mounted || heading == null) return;

    final n = name.text.trim();
    final body = adding
        ? <String, dynamic>{'name': n, 'group_id': heading}
        : <String, dynamic>{
            if (n != existing.name) 'name': n,
            if (heading != existing.groupId) 'group_id': heading,
          };
    if (body.isEmpty) return;
    await _send(existing?.id, body);
  }

  Future<void> _setActive(int id, bool active) async {
    try {
      await context.read<AdminService>().updateMaster(_table, id, {'active': active});
      if (mounted) {
        showSnack(context, active ? 'Enabled' : S.hiddenFromApp);
        await _reloadEverywhere();
      }
    } on ApiException catch (e) {
      if (mounted) showSnack(context, e.message, error: true);
    }
  }

  /// Saves a dragged heading order: only the rows whose place changed.
  Future<void> _reorderHeadings(List<ProfessionGroup> current, int oldIndex, int newIndex) async {
    if (newIndex > oldIndex) newIndex -= 1;
    if (newIndex == oldIndex) return;
    final next = [...current];
    next.insert(newIndex, next.removeAt(oldIndex));
    setState(() => _pendingHeadingOrder = next);
    try {
      final service = context.read<AdminService>();
      for (final e in sortOrderChanges(next).entries) {
        await service.updateMaster('profession_groups', e.key, {'sort_order': e.value});
      }
      if (mounted) await _reloadEverywhere();
    } on ApiException catch (e) {
      if (mounted) showSnack(context, e.message, error: true);
      if (mounted) await _load();
    } finally {
      if (mounted) setState(() => _pendingHeadingOrder = null);
    }
  }

  String _labelFor(String key) =>
      _tables.firstWhere((t) => t.key == key, orElse: () => _tables.first).label;

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    // /masters?include_inactive=true returns inactive rows too; the plain call
    // does not, so anything missing from the active list is inactive.
    final active = context.watch<MastersState>().data;
    final activeIds = switch (_table) {
      'subcastes' => active.subcastes.map((e) => e.id).toSet(),
      'educations' => active.educations.map((e) => e.id).toSet(),
      'marital_statuses' => active.maritalStatuses.map((e) => e.id).toSet(),
      'complexions' => active.complexions.map((e) => e.id).toSet(),
      'countries' => active.countries.map((e) => e.id).toSet(),
      'religions' => active.religions.map((e) => e.id).toSet(),
      'languages' => active.languages.map((e) => e.id).toSet(),
      'food_habits' => active.foodHabits.map((e) => e.id).toSet(),
      'nakshatrams' => active.nakshatrams.map((e) => e.id).toSet(),
      'zodiac_signs' => active.zodiacSigns.map((e) => e.id).toSet(),
      _ => active.communities.map((e) => e.id).toSet(),
    };

    return Scaffold(
      appBar: AppBar(title: const Text(S.masterTables)),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _addOrEdit(),
        icon: const Icon(Icons.add_rounded),
        label: Text('Add ${_labelFor(_table).toLowerCase()}'),
      ),
      body: Column(
        // Keeps the horizontal chip bar full-width instead of centred.
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            child: Row(
              children: [
                for (final t in _tables) ...[
                  ChoiceChip(
                    key: ValueKey('master-${t.key}'),
                    label: Text(t.label),
                    selected: _table == t.key,
                    onSelected: (_) => setState(() => _table = t.key),
                  ),
                  const SizedBox(width: 8),
                ],
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: _loading && rows.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : _error != null && rows.isEmpty
                    ? ErrorState(message: _error!, onRetry: _load)
                    : rows.isEmpty
                        ? EmptyState(
                            icon: Icons.list_alt_rounded,
                            title: _isSubcaste
                                ? 'No subcastes yet'
                                : 'Nothing in ${_labelFor(_table).toLowerCase()} yet',
                            message: _isSubcaste
                                ? 'Agents add them by typing on the profile form, or add one here.'
                                : null,
                          )
                        : RefreshIndicator(
                            onRefresh: _reloadEverywhere,
                            child: switch (_table) {
                              'profession_groups' => _headingsList(context),
                              'professions' => _professionsList(context),
                              _ => _simpleList(context, rows, activeIds),
                            },
                          ),
          ),
        ],
      ),
    );
  }

  /// Every other master: one row each with rename and (mostly) on / off.
  Widget _simpleList(
    BuildContext context,
    List<({int id, String label, String name})> rows,
    Set<int> activeIds,
  ) =>
      ListView.separated(
        padding: const EdgeInsets.only(bottom: 96),
        itemCount: rows.length,
        separatorBuilder: (_, _) => const Divider(height: 1),
        itemBuilder: (_, i) {
          final row = rows[i];
          return _row(
            context,
            id: row.id,
            label: row.label,
            isActive: activeIds.contains(row.id),
            onEdit: () => _addOrEdit(id: row.id, currentName: row.name),
          );
        },
      );

  Widget _row(
    BuildContext context, {
    Key? key,
    required int id,
    required String label,
    required bool isActive,
    required VoidCallback onEdit,
    String? note,
    Widget? leading,
  }) {
    final outline = Theme.of(context).colorScheme.outline;
    final subtitle = !isActive ? S.hiddenFromApp : note;
    return ListTile(
      key: key,
      leading: leading,
      title: Text(
        label,
        style: TextStyle(
          decoration: isActive ? null : TextDecoration.lineThrough,
          color: isActive ? null : outline,
        ),
      ),
      subtitle: subtitle == null ? null : Text(subtitle),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(tooltip: S.editRow, icon: const Icon(Icons.edit_outlined), onPressed: onEdit),
          if (_supportsDeactivate) Switch(value: isActive, onChanged: (on) => _setActive(id, on)),
        ],
      ),
    );
  }

  /// The profession headings (SPEC §9.25 B): add, rename, switch off, and
  /// drag ≡ to reorder.
  Widget _headingsList(BuildContext context) {
    final theme = Theme.of(context);
    final headings = _pendingHeadingOrder ?? _data.professionGroups;
    final counts = <int, int>{};
    for (final p in _data.professions) {
      final g = p.groupId;
      if (g != null) counts[g] = (counts[g] ?? 0) + 1;
    }
    return ReorderableListView.builder(
      padding: const EdgeInsets.only(bottom: 96),
      buildDefaultDragHandles: false,
      header: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
        child: Text(
          'Drag ≡ to change the order families see. Switching a heading off hides its '
          'professions too.',
          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.outline),
        ),
      ),
      itemCount: headings.length,
      onReorder: (from, to) => _reorderHeadings(headings, from, to),
      itemBuilder: (context, i) {
        final g = headings[i];
        final n = counts[g.id] ?? 0;
        return _row(
          context,
          key: ValueKey('heading-${g.id}'),
          id: g.id,
          label: g.name,
          isActive: g.active,
          note: n == 1 ? '1 profession' : '$n professions',
          onEdit: () => _addOrEdit(id: g.id, currentName: g.name),
          leading: ReorderableDragStartListener(
            index: i,
            enabled: _pendingHeadingOrder == null,
            child: const Tooltip(
              message: S.dragToReorder,
              child: Icon(Icons.drag_handle_rounded),
            ),
          ),
        );
      },
    );
  }

  /// The professions under their headings (SPEC §9.25 B). Each heading has
  /// its own + to add a profession under it; a profession under a switched-off
  /// heading is hidden from the app whatever its own switch says.
  Widget _professionsList(BuildContext context) {
    final theme = Theme.of(context);
    final sections = _data.professionSections(includeEmpty: true);
    final items = <Widget>[];
    for (final s in sections) {
      final g = s.group;
      items.add(
        Container(
          key: ValueKey('profession-heading-${g?.id ?? 'other'}'),
          color: AppColors.navyTint.withValues(alpha: 0.5),
          padding: const EdgeInsets.fromLTRB(16, 4, 4, 4),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  g == null ? S.otherProfessions : (g.active ? g.name : '${g.name} (hidden)'),
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: g == null || g.active ? AppColors.navy : theme.colorScheme.outline,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (g != null)
                IconButton(
                  tooltip: S.addUnderHeading(g.name),
                  icon: const Icon(Icons.add_circle_outline_rounded),
                  onPressed: () => _editProfession(groupId: g.id),
                )
              else
                const SizedBox(height: 48),
            ],
          ),
        ),
      );
      if (s.professions.isEmpty) {
        items.add(
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
            child: Text(
              S.noProfessionsUnderHeading,
              style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.outline),
            ),
          ),
        );
      }
      for (final p in s.professions) {
        items.add(
          _row(
            context,
            key: ValueKey('profession-${p.id}'),
            id: p.id,
            label: p.name,
            isActive: p.active,
            note: g != null && !g.active ? S.headingSwitchedOff : null,
            onEdit: () => _editProfession(existing: p),
          ),
        );
        items.add(const Divider(height: 1));
      }
    }
    return ListView(padding: const EdgeInsets.only(bottom: 96), children: items);
  }
}
