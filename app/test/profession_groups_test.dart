import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:matrimony_agents/models/master_data.dart';
import 'package:matrimony_agents/models/profile.dart';
import 'package:matrimony_agents/services/admin_service.dart';
import 'package:matrimony_agents/services/api_client.dart';
import 'package:matrimony_agents/services/profile_service.dart';
import 'package:matrimony_agents/state/masters_state.dart';
import 'package:matrimony_agents/state/profile_filters.dart';
import 'package:matrimony_agents/state/profiles_state.dart';
import 'package:matrimony_agents/ui/screens/admin/admin_masters_screen.dart';
import 'package:matrimony_agents/ui/screens/profiles/filter_sheet.dart';
import 'package:matrimony_agents/ui/strings.dart';
import 'package:matrimony_agents/ui/theme.dart';
import 'package:matrimony_agents/ui/widgets/grouped_picker.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// SPEC §9.25 B (release 3.6.0) — professions under headings: the masters
/// and profile shapes, the grouped pickers (form: headings are headers;
/// filters: a heading can be ticked), the filter query, stale saved ids, and
/// the admin's headings and heading picker.

Map<String, dynamic> _mastersJson({bool withInactive = false}) => {
      'communities': [
        {'id': 1, 'name': 'Reddy'},
      ],
      'educations': [],
      'marital_statuses': [],
      'zodiac_signs': [],
      'nakshatrams': [],
      'profession_groups': [
        {'id': 1, 'name': 'IT & Software', 'active': true, 'sort_order': 1},
        {'id': 2, 'name': 'Medical & Healthcare', 'active': true, 'sort_order': 2},
        {'id': 3, 'name': 'Engineering & Core Sectors', 'active': true, 'sort_order': 3},
        {'id': 4, 'name': 'Not Working / Others', 'active': true, 'sort_order': 4},
        if (withInactive) {'id': 5, 'name': 'Aviation', 'active': false, 'sort_order': 5},
      ],
      // Served by sort_order, name — not grouped; the app groups them.
      'professions': [
        {'id': 101, 'group_id': 1, 'name': 'Software Developer / Engineer', 'active': true},
        {'id': 201, 'group_id': 2, 'name': 'Doctor / Physician', 'active': true},
        {'id': 301, 'group_id': 3, 'name': 'Civil Engineer', 'active': true},
        {'id': 401, 'group_id': 4, 'name': 'Homemaker', 'active': true},
        {'id': 102, 'group_id': 1, 'name': 'Data Scientist', 'active': true},
        {'id': 202, 'group_id': 2, 'name': 'Nurse', 'active': true},
        {'id': 302, 'group_id': 3, 'name': 'Other Engineer', 'active': true},
        {'id': 901, 'group_id': null, 'name': 'Astrologer', 'active': true},
        if (withInactive) {'id': 501, 'group_id': 5, 'name': 'Pilot', 'active': true},
        if (withInactive) {'id': 303, 'group_id': 3, 'name': 'Welder', 'active': false},
      ],
    };

MasterData _masters({bool withInactive = false}) =>
    MasterData.fromJson(_mastersJson(withInactive: withInactive));

class _FakeProfiles extends ProfileService {
  _FakeProfiles(this.data) : super(ApiClient());

  final MasterData data;
  final queries = <Map<String, dynamic>>[];

  @override
  Future<MasterData> masters() async => data;

  @override
  Future<ProfilePage> list(Map<String, dynamic> query) async {
    queries.add(query);
    return const ProfilePage(profiles: [], total: 0, page: 1);
  }
}

class _FakeAdmin extends AdminService {
  _FakeAdmin(this.data) : super(ApiClient());

  final MasterData data;
  final added = <(String, Map<String, dynamic>)>[];
  final updated = <(String, int, Map<String, dynamic>)>[];

  @override
  Future<MasterData> allMasters() async => data;

  @override
  Future<void> addMaster(String table, Map<String, dynamic> body) async => added.add((table, body));

  @override
  Future<void> updateMaster(String table, int id, Map<String, dynamic> body) async =>
      updated.add((table, id, body));
}

Finder _sheetSearch(Type sheet) =>
    find.descendant(of: find.byType(sheet), matching: find.byType(TextField));

void main() {
  group('masters and profile shapes', () {
    test('profession_groups and group_id are parsed; sections group them in order', () {
      final m = _masters();
      expect(m.hasProfessionGroups, isTrue);
      expect(m.professionGroups.map((g) => g.name).first, 'IT & Software');
      expect(m.professions.firstWhere((p) => p.id == 202).groupId, 2);
      expect(m.professions.firstWhere((p) => p.id == 901).groupId, isNull);

      final sections = m.professionSections();
      expect(sections.map((s) => s.group?.id), [1, 2, 3, 4, null], reason: 'ungrouped last');
      expect(sections.first.professions.map((p) => p.id), [101, 102]);
      expect(sections.last.professions.map((p) => p.name), ['Astrologer']);

      expect(m.professionLabel(202), 'Medical & Healthcare › Nurse');
      expect(m.professionLabel(901), 'Astrologer');
      expect(m.professionLabel(999), isNull);
    });

    test('a heading without professions is left out, except for the admin list', () {
      final m = MasterData.fromJson({
        ..._mastersJson(),
        'professions': [
          {'id': 101, 'group_id': 1, 'name': 'Software Developer / Engineer'},
        ],
      });
      expect(m.professionSections().map((s) => s.group?.id), [1]);
      expect(m.professionSections(includeEmpty: true).map((s) => s.group?.id), [1, 2, 3, 4]);
    });

    test('an older server: no headings, a flat list', () {
      final m = MasterData.fromJson({
        'communities': [],
        'educations': [],
        'marital_statuses': [],
        'zodiac_signs': [],
        'nakshatrams': [],
        'professions': [
          {'id': 1, 'name': 'Doctor'},
        ],
      });
      expect(m.hasProfessionGroups, isFalse);
      expect(m.professions.single.groupId, isNull);
      expect(m.professionSections().single.group, isNull);
    });

    test("a profile's profession: label, group, and the fallbacks", () {
      Profile parse(Object? profession) => Profile.fromJson({
            'id': 7,
            'full_name': 'A',
            'gender': 'bride',
            'profession': profession,
            'profession_details': 'at TCS',
          });

      final p = parse({
        'id': 101,
        'name': 'Software Developer / Engineer',
        'group': {'id': 1, 'name': 'IT & Software'},
        'label': 'IT & Software › Software Developer / Engineer',
      });
      expect(p.profession!.id, 101);
      expect(p.profession!.name, 'Software Developer / Engineer');
      expect(p.profession!.group?.name, 'IT & Software');
      expect(p.profession!.label, 'IT & Software › Software Developer / Engineer');
      expect(p.professionLine, 'IT & Software › Software Developer / Engineer — at TCS');

      // Older payload: {id, name} only → the name.
      final old = parse({'id': 5, 'name': 'Doctor'});
      expect(old.profession!.label, 'Doctor');
      expect(old.profession!.group, isNull);

      // A group but no label → composed the same way.
      expect(
        parse({
          'id': 202,
          'name': 'Nurse',
          'group': {'id': 2, 'name': 'Medical & Healthcare'},
        }).profession!.label,
        'Medical & Healthcare › Nurse',
      );
      // group: null and an empty label → the name.
      expect(parse({'id': 901, 'name': 'Astrologer', 'group': null, 'label': ''}).profession!.label,
          'Astrologer');
      // Masked by the privacy toggle (SPEC §9.18 D): absent.
      expect(parse(null).profession, isNull);
      expect(parse(null).professionLine, 'at TCS');
    });
  });

  group('filters', () {
    test('headings travel as profession_group_id; the field counts once', () {
      const f = ProfileFilters(professionIds: {201}, professionGroupIds: {1, 3});
      final q = f.toQuery();
      expect(q['profession_id'], '201');
      expect(q['profession_group_id'], '1,3');
      expect(f.activeCount, 1);
      expect(const ProfileFilters(professionGroupIds: {2}).toQuery().containsKey('profession_id'),
          isFalse);
      expect(ProfileFilters.empty.toQuery().containsKey('profession_group_id'), isFalse);

      final back = ProfileFilters.decode(f.encode());
      expect(back.professionGroupIds, {1, 3});
      expect(back.professionIds, {201});
      expect(f.clearedFilters().professionGroupIds, isEmpty);
      // A preset saved by an older app has no profession_group_ids.
      expect(ProfileFilters.fromJson(const {'profession_ids': [5]}).professionGroupIds, isEmpty);
    });

    test('ids that no longer exist are dropped silently; unloaded masters change nothing', () {
      const saved = ProfileFilters(professionIds: {5, 201}, professionGroupIds: {1, 77}, gender: 'bride');
      final pruned = saved.withKnownProfessions(_masters());
      expect(pruned.professionIds, {201});
      expect(pruned.professionGroupIds, {1});
      expect(pruned.gender, 'bride', reason: 'everything else is kept');
      expect(identical(saved.withKnownProfessions(MasterData.empty), saved), isTrue);
      const clean = ProfileFilters(professionIds: {201});
      expect(identical(clean.withKnownProfessions(_masters()), clean), isTrue);
    });

    test('applying a preset with masters drops the stale ids before the query', () async {
      SharedPreferences.setMockInitialValues({});
      final service = _FakeProfiles(_masters());
      final state = ProfilesState(service);
      await state.applyPreset(
        const FilterPreset(
          name: 'old',
          filters: ProfileFilters(professionIds: {5, 202}, professionGroupIds: {66}),
        ),
        masters: _masters(),
      );
      expect(state.filters.professionIds, {202});
      expect(state.filters.professionGroupIds, isEmpty);
      expect(service.queries.last['profession_id'], '202');
      expect(service.queries.last.containsKey('profession_group_id'), isFalse);
      state.dispose();
    });
  });

  group('filterPickerGroups', () {
    final groups = professionPickerGroups(_masters());
    /// "1: 101 102" per group — comparable, unlike records holding lists.
    List<String> shape(List<PickerGroup> gs) =>
        [for (final g in gs) '${g.id}: ${g.options.map((o) => o.id).join(' ')}'.trim()];

    test('the groups as the masters order them, ungrouped last as "Other professions"', () {
      expect(shape(groups), ['1: 101 102', '2: 201 202', '3: 301 302', '4: 401', 'null: 901']);
      expect(groups.last.label, S.otherProfessions);
    });

    test('a heading match brings all of its options', () {
      expect(shape(filterPickerGroups(groups, 'MEDICAL')), ['2: 201 202']);
    });

    test('an option match stays under its heading, across headings', () {
      // "engineer": the IT profession, and every Engineering one (its heading matches).
      expect(shape(filterPickerGroups(groups, 'engineer')), ['1: 101', '3: 301 302']);
      expect(shape(filterPickerGroups(groups, 'nurse')), ['2: 202']);
      expect(filterPickerGroups(groups, 'zzz'), isEmpty);
      expect(identical(filterPickerGroups(groups, '  '), groups), isTrue);
    });

    test('ticked options and headings stay in view while searching', () {
      expect(
        shape(filterPickerGroups(groups, 'nurse', keep: {401}, keepGroups: {1})),
        ['1:', '2: 202', '4: 401'],
      );
    });

    test('groupedOptionLabel: "Heading › Option"; no heading for the other section', () {
      expect(groupedOptionLabel(groups, 102), 'IT & Software › Data Scientist');
      expect(groupedOptionLabel(groups, 901), 'Astrologer');
      expect(groupedOptionLabel(groups, 5), isNull);
      expect(groupedOptionLabel(groups, null), isNull);
    });
  });

  group('form picker (single choice)', () {
    testWidgets('headings cannot be picked; search by heading and by profession; pick, None',
        (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      int? value;
      final changes = <int?>[];
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(16),
            child: StatefulBuilder(
              builder: (context, setState) => GroupedSelectField(
                label: S.profession,
                icon: Icons.work_outline_rounded,
                groups: professionPickerGroups(_masters()),
                value: value,
                onChanged: (v) => setState(() {
                  changes.add(v);
                  value = v;
                }),
              ),
            ),
          ),
        ),
      ));
      expect(find.text('—'), findsOneWidget);

      await tester.tap(find.byType(GroupedSelectField));
      await tester.pumpAndSettle();
      expect(find.byType(GroupedPickerSheet), findsOneWidget);
      expect(find.text(S.searchIn(S.profession)), findsOneWidget);
      // Heading rows are plain headers — no checkbox, nothing happens on tap.
      final heading = find.byKey(const ValueKey('pick-group-1'));
      expect(heading, findsOneWidget);
      expect(find.descendant(of: heading, matching: find.byType(Checkbox)), findsNothing);
      await tester.tap(heading);
      await tester.pumpAndSettle();
      expect(find.byType(GroupedPickerSheet), findsOneWidget);
      expect(changes, isEmpty);

      // By heading: every Medical profession, nothing else.
      await tester.enterText(_sheetSearch(GroupedPickerSheet), 'medical');
      await tester.pump();
      expect(find.byKey(const ValueKey('pick-201')), findsOneWidget);
      expect(find.byKey(const ValueKey('pick-202')), findsOneWidget);
      expect(find.byKey(const ValueKey('pick-101')), findsNothing);
      expect(find.byKey(const ValueKey('pick-group-1')), findsNothing);
      expect(find.byKey(const ValueKey('pick-none')), findsNothing, reason: 'None only without search');

      // By profession: the matches under each of their headings, in order.
      await tester.enterText(_sheetSearch(GroupedPickerSheet), 'engineer');
      await tester.pump();
      for (final k in ['pick-group-1', 'pick-101', 'pick-group-3', 'pick-301', 'pick-302']) {
        expect(find.byKey(ValueKey(k)), findsOneWidget, reason: k);
      }
      expect(find.byKey(const ValueKey('pick-102')), findsNothing);
      double y(String k) => tester.getTopLeft(find.byKey(ValueKey(k))).dy;
      expect(y('pick-group-1') < y('pick-101'), isTrue);
      expect(y('pick-101') < y('pick-group-3'), isTrue);
      expect(y('pick-group-3') < y('pick-301'), isTrue);

      await tester.tap(find.byKey(const ValueKey('pick-301')));
      await tester.pumpAndSettle();
      expect(find.byType(GroupedPickerSheet), findsNothing);
      expect(changes, [301]);
      expect(find.text('Engineering & Core Sectors › Civil Engineer'), findsOneWidget);

      // Reopen: the pick is marked; None clears.
      await tester.tap(find.byType(GroupedSelectField));
      await tester.pumpAndSettle();
      expect(
        find.descendant(of: find.byKey(const ValueKey('pick-301')), matching: find.byIcon(Icons.check_rounded)),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const ValueKey('pick-none')));
      await tester.pumpAndSettle();
      expect(changes, [301, null]);
      expect(find.text('—'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('filter sheet (multi choice, headings tickable)', () {
    testWidgets('tick a heading + a profession → chips and query; stale ids dropped; chips remove',
        (tester) async {
      tester.view.physicalSize = const Size(400, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final masters = MastersState(_FakeProfiles(_masters()));
      await masters.load();
      ProfileFilters? result;
      await tester.pumpWidget(ChangeNotifierProvider<MastersState>.value(
        value: masters,
        child: MaterialApp(
          theme: AppTheme.light(),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async => result = await FilterSheet.show(
                  context,
                  // 999 and heading 77 no longer exist (saved before v2.15).
                  const ProfileFilters(professionIds: {999, 202}, professionGroupIds: {77}),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();

      final field = find.byKey(const ValueKey('profession-filter'));
      await tester.ensureVisible(field);
      await tester.pumpAndSettle();
      // Only the known one shows; the stale ids are gone without a word.
      expect(find.descendant(of: field, matching: find.byType(InputChip)), findsOneWidget);
      expect(find.byKey(const ValueKey('chip-profession-202')), findsOneWidget);
      expect(find.byKey(const ValueKey('chips-${S.profession}')), findsNothing,
          reason: 'not the flat chips any more');

      await tester.tap(find.descendant(of: field, matching: find.byType(InputDecorator)));
      await tester.pumpAndSettle();
      expect(find.byType(GroupedPickerSheet), findsOneWidget);

      // A heading is tickable here: "All of IT & Software".
      expect(find.text(S.allOfHeading('IT & Software')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('pick-group-1')));
      await tester.pump();
      for (final id in [101, 102]) {
        final tile = tester.widget<CheckboxListTile>(find.byKey(ValueKey('pick-$id')));
        expect(tile.value, isTrue, reason: 'included in the ticked heading');
        expect(tile.onChanged, isNull, reason: 'not editable one by one');
      }

      // Search: the ticked heading and the ticked Nurse stay; Doctor is found.
      await tester.enterText(_sheetSearch(GroupedPickerSheet), 'doctor');
      await tester.pump();
      expect(find.byKey(const ValueKey('pick-group-1')), findsOneWidget);
      expect(find.byKey(const ValueKey('pick-202')), findsOneWidget);
      expect(find.byKey(const ValueKey('pick-101')), findsNothing);
      await tester.tap(find.byKey(const ValueKey('pick-201')));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, S.done));
      await tester.pumpAndSettle();

      expect(find.text(S.headingAllChip('IT & Software')), findsOneWidget);
      expect(find.text('IT & Software (all)'), findsOneWidget);
      expect(find.byKey(const ValueKey('chip-profession-201')), findsOneWidget);
      expect(find.descendant(of: field, matching: find.text('Doctor / Physician')), findsOneWidget);

      // Remove Nurse from its chip.
      await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('chip-profession-202')),
        matching: find.byTooltip(S.remove),
      ));
      await tester.pump();
      expect(find.byKey(const ValueKey('chip-profession-202')), findsNothing);

      await tester.tap(find.widgetWithText(FilledButton, S.apply));
      await tester.pumpAndSettle();
      expect(result!.professionGroupIds, {1});
      expect(result!.professionIds, {201});
      final q = result!.toQuery();
      expect(q['profession_group_id'], '1');
      expect(q['profession_id'], '201');
      expect(tester.takeException(), isNull);
    });

    testWidgets('ticking a heading drops the single ticks under it; Clear all empties both',
        (tester) async {
      GroupedSelection? picked;
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async => picked = await showGroupedMultiPickerSheet(
                context,
                title: S.profession,
                groups: professionPickerGroups(_masters()),
                selected: const GroupedSelection(options: {201, 101}),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('pick-group-2')));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, S.done));
      await tester.pumpAndSettle();
      expect(picked!.groups, {2});
      expect(picked!.options, {101}, reason: 'Doctor is inside Medical now');

      // Ticking then unticking the heading leaves its professions unticked.
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('pick-group-2')));
      await tester.pump();
      expect(tester.widget<CheckboxListTile>(find.byKey(const ValueKey('pick-201'))).value, isTrue);
      await tester.tap(find.byKey(const ValueKey('pick-group-2')));
      await tester.pump();
      expect(tester.widget<CheckboxListTile>(find.byKey(const ValueKey('pick-201'))).value, isFalse);
      await tester.tap(find.widgetWithText(TextButton, S.clearAll));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, S.done));
      await tester.pumpAndSettle();
      expect(picked!.isEmpty, isTrue);
    });
  });

  group('admin: headings and the heading picker', () {
    Future<_FakeAdmin> pumpAdmin(WidgetTester tester) async {
      tester.view.physicalSize = const Size(420, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final data = _masters(withInactive: true);
      final admin = _FakeAdmin(data);
      final profiles = _FakeProfiles(_masters());
      await tester.pumpWidget(MultiProvider(
        providers: [
          Provider<AdminService>.value(value: admin),
          ChangeNotifierProvider<MastersState>(create: (_) => MastersState(profiles)),
        ],
        child: MaterialApp(theme: AppTheme.light(), home: const AdminMastersScreen()),
      ));
      await tester.pumpAndSettle();
      return admin;
    }

    test('sortOrderChanges: only the rows whose place changed', () {
      const a = ProfessionGroup(id: 1, name: 'A', sortOrder: 1);
      const b = ProfessionGroup(id: 2, name: 'B', sortOrder: 2);
      const c = ProfessionGroup(id: 3, name: 'C', sortOrder: 3);
      expect(sortOrderChanges(const [a, b, c]), isEmpty);
      expect(sortOrderChanges(const [c, a, b]), {3: 1, 1: 2, 2: 3});
      expect(sortOrderChanges(const [a, c, b]), {3: 2, 2: 3});
      // Seeded orders with gaps are renumbered once.
      expect(sortOrderChanges(const [ProfessionGroup(id: 9, name: 'X', sortOrder: 10)]), {9: 1});
    });

    testWidgets('Profession headings: counts, switch off, drag to reorder', (tester) async {
      final admin = await pumpAdmin(tester);
      await tester.ensureVisible(find.byKey(const ValueKey('master-profession_groups')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('master-profession_groups')));
      await tester.pumpAndSettle();

      expect(find.text('IT & Software'), findsOneWidget);
      expect(find.text('2 professions'), findsNWidgets(2), reason: 'IT and Medical');
      expect(find.text('3 professions'), findsOneWidget, reason: 'Engineering, the off one too');
      // The switched-off heading reads as hidden.
      final aviation = find.byKey(const ValueKey('heading-5'));
      expect(find.descendant(of: aviation, matching: find.text(S.hiddenFromApp)), findsOneWidget);

      await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('heading-2')),
        matching: find.byType(Switch),
      ));
      await tester.pumpAndSettle();
      expect(admin.updated.last.$1, 'profession_groups');
      expect(admin.updated.last.$2, 2);
      expect(admin.updated.last.$3, {'active': false});

      // Drag "Not Working / Others" above "IT & Software".
      final handle = find.descendant(
        of: find.byKey(const ValueKey('heading-4')),
        matching: find.byIcon(Icons.drag_handle_rounded),
      );
      final top = tester.getTopLeft(find.byKey(const ValueKey('heading-1'))).dy;
      final gesture = await tester.startGesture(tester.getCenter(handle));
      await tester.pump();
      final steps = ((tester.getCenter(handle).dy - top) / 20).ceil() + 2;
      for (var i = 0; i < steps; i++) {
        await gesture.moveBy(const Offset(0, -20));
        await tester.pump(const Duration(milliseconds: 16));
      }
      await gesture.up();
      await tester.pumpAndSettle();
      final moves = {
        for (final u in admin.updated.where((u) => u.$1 == 'profession_groups' && u.$3.containsKey('sort_order')))
          u.$2: u.$3['sort_order'],
      };
      expect(moves[4], 1, reason: 'moved to the top');
      expect(moves[1], 2);
      expect(moves.containsKey(5), isFalse, reason: 'Aviation kept its place');
      expect(tester.takeException(), isNull);
    });

    testWidgets('Professions: grouped by heading; adding needs a heading; editing moves one',
        (tester) async {
      final admin = await pumpAdmin(tester);
      await tester.ensureVisible(find.byKey(const ValueKey('master-professions')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('master-professions')));
      await tester.pumpAndSettle();

      // Grouped: heading rows, the off heading's professions marked.
      expect(find.byKey(const ValueKey('profession-heading-1')), findsOneWidget);
      expect(find.byKey(const ValueKey('profession-heading-other')), findsOneWidget);
      double y(String k) => tester.getTopLeft(find.byKey(ValueKey(k))).dy;
      expect(y('profession-heading-1') < y('profession-101'), isTrue);
      expect(y('profession-102') < y('profession-heading-2'), isTrue, reason: 'grouped, not served order');
      expect(
        find.descendant(of: find.byKey(const ValueKey('profession-501')), matching: find.text(S.headingSwitchedOff)),
        findsOneWidget,
      );

      // Add with the FAB: Save without a heading is refused in the dialog.
      await tester.tap(find.byType(FloatingActionButton));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('heading-picker')), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextFormField, 'Name'), 'Radiologist');
      await tester.tap(find.widgetWithText(FilledButton, S.save));
      await tester.pumpAndSettle();
      expect(find.text(S.chooseHeading), findsOneWidget);
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(admin.added, isEmpty);

      // Pick Medical (5 headings: a plain dropdown) and save.
      await tester.tap(find.byKey(const ValueKey('heading-picker')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Medical & Healthcare').last);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, S.save));
      await tester.pumpAndSettle();
      expect(admin.added.single.$1, 'professions');
      expect(admin.added.single.$2, {'name': 'Radiologist', 'group_id': 2});

      // The + on a heading row preselects that heading.
      await tester.tap(find.byTooltip(S.addUnderHeading('Engineering & Core Sectors')));
      await tester.pumpAndSettle();
      expect(
        find.descendant(of: find.byType(AlertDialog), matching: find.text('Engineering & Core Sectors')),
        findsOneWidget,
      );
      await tester.enterText(find.widgetWithText(TextFormField, 'Name'), 'Mining Engineer');
      await tester.tap(find.widgetWithText(FilledButton, S.save));
      await tester.pumpAndSettle();
      expect(admin.added.last.$2, {'name': 'Mining Engineer', 'group_id': 3});

      // Edit Nurse: move it under "Not Working / Others"; only group_id travels.
      await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('profession-202')),
        matching: find.byIcon(Icons.edit_outlined),
      ));
      await tester.pumpAndSettle();
      expect(find.descendant(of: find.byType(AlertDialog), matching: find.text('Medical & Healthcare')),
          findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('heading-picker')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Not Working / Others').last);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, S.save));
      await tester.pumpAndSettle();
      expect(admin.updated.last.$1, 'professions');
      expect(admin.updated.last.$2, 202);
      expect(admin.updated.last.$3, {'group_id': 4}, reason: 'the name did not change');
      expect(tester.takeException(), isNull);
    });
  });
}
