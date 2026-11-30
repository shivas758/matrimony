import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gandharva/models/customer.dart';
import 'package:gandharva/models/master_data.dart';
import 'package:gandharva/models/profile.dart';
import 'package:gandharva/services/api_client.dart';
import 'package:gandharva/services/customer_auth_service.dart';
import 'package:gandharva/services/profile_service.dart';
import 'package:gandharva/state/auth_state.dart';
import 'package:gandharva/state/browse_filters.dart';
import 'package:gandharva/state/masters_state.dart';
import 'package:gandharva/ui/screens/browse/filter_sheet.dart';
import 'package:gandharva/ui/screens/browse/profile_card.dart';
import 'package:gandharva/ui/screens/my_profile/profile_form_screen.dart';
import 'package:gandharva/ui/strings.dart';
import 'package:gandharva/ui/theme.dart';
import 'package:gandharva/ui/widgets/common.dart';
import 'package:gandharva/ui/widgets/profile_sections.dart';
import 'package:gandharva/ui/widgets/searchable_list.dart';
import 'package:provider/provider.dart';

import 'models_test.dart' show publicProfileJson;
import 'wedbook_test.dart' show mastersJson, ownProfileJson, wedbookMeJson;

// SPEC §9.25 B (Wedbook Matrimony 3.6.0): professions sit under headings.
// The profile form's Occupation picker shows the headings as section headers
// that cannot be picked; Browse → Filters can take a whole heading ("All of
// …" → `profession_group_id`); every screen shows `profession.label`.

Map<String, dynamic> _p(int id, String name, int? groupId) => {'id': id, 'name': name, 'group_id': groupId};

/// GET /masters of a v2.15 server: headings, and professions in the server's
/// order (sort_order, then name — so the headings interleave). 999 has no
/// heading, 998 one this app does not know: both come last.
Map<String, dynamic> groupedMastersJson() => {
      ...mastersJson(),
      'profession_groups': [
        {'id': 1, 'name': 'IT & Software', 'active': true, 'sort_order': 1},
        {'id': 2, 'name': 'Medical & Healthcare', 'active': true, 'sort_order': 2},
        {'id': 3, 'name': 'Engineering & Core Sectors', 'active': true, 'sort_order': 3},
        {'id': 12, 'name': 'Not Working / Others', 'active': true, 'sort_order': 12},
      ],
      'professions': [
        _p(101, 'Software Developer / Engineer', 1),
        _p(201, 'Doctor / Physician', 2),
        _p(301, 'Civil Engineer', 3),
        _p(1201, 'Homemaker', 12),
        _p(102, 'Data Scientist / Data Analyst', 1),
        _p(202, 'Nurse', 2),
        _p(302, 'Mechanical Engineer', 3),
        _p(103, 'AI / Machine Learning Engineer', 1),
        _p(999, 'Astronaut', null),
        _p(998, 'Sommelier', 77),
      ],
    };

const _itLabel = 'IT & Software › Software Developer / Engineer';

Map<String, dynamic> _professionJson() => {
      'id': 101,
      'name': 'Software Developer / Engineer',
      'group': {'id': 1, 'name': 'IT & Software'},
      'label': _itLabel,
    };

// ============================================================ fakes / host

class _FakeAuth extends AuthState {
  _FakeAuth(this._c, ApiClient api) : super(api: api, auth: CustomerAuthService(api));

  final Customer _c;

  @override
  Customer? get customer => _c;

  @override
  AgentCard? get agent => _c.agent;

  @override
  Future<bool> refresh() async => true;

  @override
  Future<void> refreshCustomer() async {}
}

class _FakeProfiles extends ProfileService {
  _FakeProfiles(super.api, this._masters, this._own);

  final Map<String, dynamic> _masters;
  final Map<String, dynamic> _own;
  Map<String, dynamic>? patched;

  @override
  Future<MasterData> masters() async => MasterData.fromJson(_masters);

  @override
  Future<Profile> myProfile(int id) async => Profile.fromJson(_own);

  @override
  Future<Profile> updateProfile(int id, Map<String, dynamic> fields) async {
    patched = fields;
    return Profile.fromJson(_own);
  }
}

class _Host {
  _Host({Map<String, dynamic>? masters, Map<String, dynamic>? own})
      : own = own ?? ownProfileJson() {
    profiles = _FakeProfiles(api, masters ?? groupedMastersJson(), this.own);
    mastersState = MastersState(profiles);
  }

  final api = ApiClient();
  final Map<String, dynamic> own;
  late final _FakeProfiles profiles;
  late final MastersState mastersState;
  BrowseFilters? result;
  bool closed = false;

  Widget wrap(Widget child) => MultiProvider(
        providers: [
          Provider<ApiClient>.value(value: api),
          Provider<ProfileService>.value(value: profiles),
          ChangeNotifierProvider<MastersState>.value(value: mastersState),
          ChangeNotifierProvider<AuthState>(
            create: (_) => _FakeAuth(Customer.fromJson(wedbookMeJson()), api),
          ),
        ],
        child: MaterialApp(theme: AppTheme.light(), home: child),
      );

  /// Masters loaded (Browse does it first), the filter sheet open.
  Future<void> openFilters(WidgetTester tester, [BrowseFilters initial = BrowseFilters.empty]) async {
    await mastersState.load();
    await tester.pumpWidget(wrap(Builder(
      builder: (context) => Scaffold(
        body: Center(
          child: TextButton(
            onPressed: () async {
              result = await FilterSheet.show(context, initial, communities: const [], guest: true);
              closed = true;
            },
            child: const Text('open'),
          ),
        ),
      ),
    )));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
  }

  Future<BrowseFilters> apply(WidgetTester tester) async {
    await tester.tap(find.text(S.apply));
    await tester.pumpAndSettle();
    expect(closed, isTrue);
    return result!;
  }
}

/// 360 × 800 dp, or [size] in physical pixels at 3x.
void _phone(WidgetTester tester, {Size size = const Size(1080, 2400)}) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

Finder _check(String label) => find.widgetWithText(CheckboxListTile, label);
Finder _tile(String label) => find.widgetWithText(ListTile, label);
final _professionField = find.byType(GroupedMultiPickerField);
Finder _chip(String label) =>
    find.descendant(of: _professionField, matching: find.widgetWithText(InputChip, label));

/// Brings the profession filter into view (the sheet's list builds lazily).
Future<void> _showProfessionField(WidgetTester tester) async {
  final list = find.descendant(of: find.byType(FilterSheet), matching: find.byType(Scrollable)).first;
  await tester.scrollUntilVisible(_professionField, 200, scrollable: list);
  await tester.pumpAndSettle();
  await Scrollable.ensureVisible(tester.element(_professionField), alignment: 0.3);
  await tester.pumpAndSettle();
}

/// Opens the profession filter's picker — a tap on the field's leading
/// icon, clear of the chips and their ×.
Future<void> _openProfessionFilter(WidgetTester tester) async {
  await _showProfessionField(tester);
  await tester.tapAt(tester.getTopLeft(_professionField) + const Offset(18, 18));
  await tester.pumpAndSettle();
}

void main() {
  // ================================================================== models

  group('masters: professions under headings', () {
    test('headings in the server order, professions under them, the unknown ones last', () {
      final m = MasterData.fromJson(groupedMastersJson());
      expect(m.professionGroups.map((g) => g.name), [
        'IT & Software',
        'Medical & Healthcare',
        'Engineering & Core Sectors',
        'Not Working / Others',
      ]);
      expect(m.professions.first.groupId, 1);
      expect(m.professions.firstWhere((p) => p.id == 999).groupId, isNull);
      expect(m.hasProfessionGroups, isTrue);

      final sections = m.professionSections;
      expect(sections.map((s) => s.group?.name), [
        'IT & Software',
        'Medical & Healthcare',
        'Engineering & Core Sectors',
        'Not Working / Others',
        null,
      ]);
      expect(sections.first.professions.map((p) => p.id), [101, 102, 103], reason: 'server order kept');
      expect(sections.last.professions.map((p) => p.id), [999, 998]);

      expect(m.professionLabel(301), 'Engineering & Core Sectors › Civil Engineer');
      expect(m.professionLabel(998), 'Sommelier', reason: 'unknown heading: the name alone');
      expect(m.professionLabel(5), isNull);
      expect(m.professionGroupName(2), 'Medical & Healthcare');
    });

    test('an older server (no headings): one flat list, no headings anywhere', () {
      final m = MasterData.fromJson(mastersJson());
      expect(m.professionGroups, isEmpty);
      expect(m.hasProfessionGroups, isFalse);
      expect(m.professionSections.single.group, isNull);
      expect(m.professionLabel(2), 'Software Engineer');
    });

    test('picker groups: headings as the masters give them, "Other professions" last', () {
      final groups = professionPickGroups(MasterData.fromJson(groupedMastersJson()));
      expect(groups.map((g) => g.label), [
        'IT & Software',
        'Medical & Healthcare',
        'Engineering & Core Sectors',
        'Not Working / Others',
        S.otherProfessions,
      ]);
      expect(groups.map((g) => g.id), [1, 2, 3, 12, null], reason: 'the last bucket can never be ticked');
      expect(groupedLabel(groups[2], groups[2].options.first), 'Engineering & Core Sectors › Civil Engineer');
    });

    test('search: a heading keeps all of it; a profession stays under its heading', () {
      final groups = professionPickGroups(MasterData.fromJson(groupedMastersJson()));
      Map<String, List<String>> shown(String q) => {
            for (final g in filterGroups(groups, q)) g.label: [for (final o in g.options) o.label],
          };
      expect(shown(''), hasLength(5));
      expect(shown('medical'), {
        'Medical & Healthcare': ['Doctor / Physician', 'Nurse'],
      });
      expect(shown('ENGINEER'), {
        'IT & Software': ['Software Developer / Engineer', 'AI / Machine Learning Engineer'],
        'Engineering & Core Sectors': ['Civil Engineer', 'Mechanical Engineer'],
      }, reason: '"Engineering" heading matches too: all of it');
      expect(shown('nurs'), {
        'Medical & Healthcare': ['Nurse'],
      });
      expect(shown('zzz'), isEmpty);
    });
  });

  group('a profile\'s profession', () {
    test('label "Heading › Profession" from the server; the name stays the profession', () {
      final p = Profile.fromJson({...publicProfileJson(), 'profession': _professionJson()});
      expect(p.profession!.id, 101);
      expect(p.profession!.name, 'Software Developer / Engineer');
      expect(p.profession!.group!.name, 'IT & Software');
      expect(p.profession!.label, _itLabel);
      expect(p.professionLine, '$_itLabel — Infosys, Hyderabad');
    });

    test('older payloads: no label → built from the heading; neither → the name', () {
      final noLabel = Profile.fromJson({
        ...publicProfileJson(),
        'profession': {
          'id': 201,
          'name': 'Doctor / Physician',
          'group': {'id': 2, 'name': 'Medical & Healthcare'},
        },
      });
      expect(noLabel.profession!.label, 'Medical & Healthcare › Doctor / Physician');
      final old = Profile.fromJson(publicProfileJson());
      expect(old.profession!.group, isNull);
      expect(old.profession!.label, 'Software Engineer');
      final blank = Profile.fromJson({
        ...publicProfileJson(),
        'profession': {'id': 2, 'name': 'Software Engineer', 'group': null, 'label': '  '},
      });
      expect(blank.profession!.label, 'Software Engineer');
      final hidden = Profile.fromJson({...publicProfileJson(), 'profession': null});
      expect(hidden.profession, isNull);
    });

    test('guest cards read the label too (job = profession, else occupation type)', () {
      final guest = Profile.fromJson({
        'id': 31,
        'gender': 'groom',
        'age': 30,
        'profession': _professionJson(),
        'occupation_type': {'id': 1, 'name': 'Private job'},
        'locked': true,
      });
      expect(guest.jobLabel, _itLabel);
    });
  });

  group('Browse filters: profession_group_id', () {
    test('headings travel as profession_group_id, professions as profession_id; one filter', () {
      const f = BrowseFilters(professionIds: {201}, professionGroupIds: {3, 1});
      final q = f.toQuery();
      expect(q['profession_group_id'], '1,3');
      expect(q['profession_id'], '201');
      expect(f.activeCount, 1);
      expect(const BrowseFilters(professionGroupIds: {1}).activeCount, 1);
      expect(const BrowseFilters(professionGroupIds: {1}).toQuery().containsKey('profession_id'), isFalse);
      expect(f.clearedFilters().toQuery().containsKey('profession_group_id'), isFalse);
      expect(f.forGuest().professionGroupIds, {1, 3}, reason: 'guests filter by heading too');
    });

    test('ids the masters no longer list are dropped', () {
      const saved = BrowseFilters(professionIds: {201, 555}, professionGroupIds: {1, 77}, educationIds: {4});
      final kept = saved.withKnownProfessions(professions: {101, 201}, groups: {1, 2});
      expect(kept.professionIds, {201});
      expect(kept.professionGroupIds, {1});
      expect(kept.educationIds, {4}, reason: 'other filters untouched');
    });
  });

  // ================================================================== form

  group('profile form: the Occupation picker under headings', () {
    Finder occupation() => find.widgetWithText(SearchablePickerField, S.occupation);

    Future<_Host> openStep2(WidgetTester tester) async {
      _phone(tester);
      final host = _Host(own: {...ownProfileJson(), 'profession': _professionJson()});
      await tester.pumpWidget(host.wrap(ProfileFormScreen(existing: Profile.fromJson(host.own))));
      await tester.pumpAndSettle();
      await tester.tap(find.text(S.stepProfessionalShort));
      await tester.pumpAndSettle();
      await tester.ensureVisible(occupation());
      await tester.pumpAndSettle();
      return host;
    }

    testWidgets('the field reads "Heading › Profession"; headings are not choices; search by both',
        (tester) async {
      final host = await openStep2(tester);
      expect(find.descendant(of: occupation(), matching: find.text(_itLabel)), findsOneWidget);

      await tester.tap(occupation());
      await tester.pumpAndSettle();
      final search = find.widgetWithText(TextField, S.searchIn(S.occupation));
      expect(search, findsOneWidget);
      // Headings are plain section headers — never a tile to tap.
      for (final heading in ['IT & Software', 'Medical & Healthcare', 'Engineering & Core Sectors']) {
        expect(find.text(heading), findsOneWidget, reason: heading);
        expect(_tile(heading), findsNothing, reason: heading);
      }
      expect(find.text(S.allOf('IT & Software')), findsNothing, reason: 'no whole headings in the form');
      expect(_tile('Software Developer / Engineer'), findsOneWidget);
      await tester.tap(find.text('Medical & Healthcare'));
      await tester.pumpAndSettle();
      expect(search, findsOneWidget, reason: 'tapping a heading picks nothing');

      // "medical" — the heading: every one of its professions.
      await tester.enterText(search, 'medical');
      await tester.pump();
      expect(find.text('Medical & Healthcare'), findsOneWidget);
      expect(_tile('Doctor / Physician'), findsOneWidget);
      expect(_tile('Nurse'), findsOneWidget);
      expect(_tile('Civil Engineer'), findsNothing);
      expect(find.text('IT & Software'), findsNothing);

      // "engineer" — the matches, under each heading they belong to.
      await tester.enterText(search, 'engineer');
      await tester.pump();
      expect(find.text('IT & Software'), findsOneWidget);
      expect(find.text('Engineering & Core Sectors'), findsOneWidget);
      expect(find.text('Medical & Healthcare'), findsNothing);
      expect(_tile('AI / Machine Learning Engineer'), findsOneWidget);
      expect(_tile('Data Scientist / Data Analyst'), findsNothing);
      expect(_tile('Mechanical Engineer'), findsOneWidget);
      expect(
        tester.getTopLeft(find.text('Engineering & Core Sectors')).dy,
        lessThan(tester.getTopLeft(_tile('Civil Engineer')).dy),
        reason: 'the results stay under their heading',
      );

      await tester.tap(_tile('Civil Engineer'));
      await tester.pumpAndSettle();
      expect(search, findsNothing, reason: 'a profession closes the sheet');
      expect(
        find.descendant(of: occupation(), matching: find.text('Engineering & Core Sectors › Civil Engineer')),
        findsOneWidget,
      );

      await tester.tap(find.text(S.save));
      await tester.pumpAndSettle();
      expect(host.profiles.patched!['profession_id'], 301, reason: 'only a profession is ever stored');
      expect(tester.takeException(), isNull);
    });

    testWidgets('a long "Heading › Profession" fits a narrow phone', (tester) async {
      _phone(tester, size: const Size(960, 1700));
      final host = _Host(own: {
        ...ownProfileJson(),
        'profession': {
          'id': 102,
          'name': 'Data Scientist / Data Analyst',
          'group': {'id': 1, 'name': 'IT & Software'},
          'label': 'IT & Software › Data Scientist / Data Analyst',
        },
      });
      await tester.pumpWidget(host.wrap(ProfileFormScreen(existing: Profile.fromJson(host.own))));
      await tester.pumpAndSettle();
      await tester.tap(find.text(S.stepProfessionalShort));
      await tester.pumpAndSettle();
      await tester.ensureVisible(occupation());
      await tester.pumpAndSettle();
      expect(find.text('IT & Software › Data Scientist / Data Analyst'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('an older server (no headings): the plain list as before', (tester) async {
      _phone(tester);
      final host = _Host(masters: mastersJson());
      await tester.pumpWidget(host.wrap(ProfileFormScreen(existing: Profile.fromJson(host.own))));
      await tester.pumpAndSettle();
      await tester.tap(find.text(S.stepProfessionalShort));
      await tester.pumpAndSettle();
      expect(occupation(), findsNothing, reason: 'one profession: a dropdown');
      expect(find.widgetWithText(DropdownButtonFormField<int>, S.occupation), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  // ================================================================== filters

  group('Browse → Filters: a heading can be ticked', () {
    testWidgets('"All of IT & Software" + Doctor → chips and the query (profession_group_id)', (tester) async {
      _phone(tester);
      final host = _Host();
      await host.openFilters(tester);
      expect(find.descendant(of: _professionField, matching: find.text(S.anyValue)), findsOneWidget);
      await _openProfessionFilter(tester);

      // A profession picked one by one, then its whole heading: covered.
      await tester.tap(_check('Data Scientist / Data Analyst'));
      await tester.pump();
      expect(find.text(S.selectedCount(1)), findsOneWidget);
      await tester.tap(_check(S.allOf('IT & Software')));
      await tester.pump();
      expect(find.text(S.selectedCount(1)), findsOneWidget, reason: 'the heading replaces its profession');
      for (final name in ['Software Developer / Engineer', 'Data Scientist / Data Analyst']) {
        final tile = tester.widget<CheckboxListTile>(_check(name));
        expect(tile.value, isTrue, reason: '$name is included');
        expect(tile.onChanged, isNull, reason: '$name cannot be unticked on its own');
      }
      expect(tester.widget<CheckboxListTile>(_check('Doctor / Physician')).value, isFalse);
      // "All of" is for real headings only.
      final sheetList = find.byType(Scrollable).last;
      await tester.scrollUntilVisible(find.text(S.otherProfessions), 200, scrollable: sheetList);
      expect(_check(S.otherProfessions), findsNothing);
      expect(_check(S.allOf(S.otherProfessions)), findsNothing);

      // Search by heading in the filter too: "All of" stays on offer.
      await tester.enterText(find.widgetWithText(TextField, S.searchIn(S.profession)), 'medical');
      await tester.pump();
      expect(_check(S.allOf('Medical & Healthcare')), findsOneWidget);
      expect(_check('Nurse'), findsOneWidget);
      expect(_check(S.allOf('IT & Software')), findsNothing);
      await tester.tap(_check('Doctor / Physician'));
      await tester.pump();
      expect(find.text(S.selectedCount(2)), findsOneWidget);
      await tester.tap(find.text(S.done));
      await tester.pumpAndSettle();

      expect(_chip('IT & Software (all)'), findsOneWidget);
      expect(_chip('Doctor / Physician'), findsOneWidget);
      expect(_chip('Data Scientist / Data Analyst'), findsNothing);

      final f = await host.apply(tester);
      expect(f.professionGroupIds, {1});
      expect(f.professionIds, {201});
      final q = f.toQuery();
      expect(q['profession_group_id'], '1');
      expect(q['profession_id'], '201');
      expect(tester.takeException(), isNull);
    });

    testWidgets("a chip's × removes a heading; unticking the heading frees its professions", (tester) async {
      _phone(tester);
      final host = _Host();
      await host.openFilters(tester, const BrowseFilters(professionGroupIds: {1, 3}, professionIds: {202}));
      await _showProfessionField(tester);
      expect(_chip('IT & Software (all)'), findsOneWidget);
      expect(_chip('Engineering & Core Sectors (all)'), findsOneWidget);
      expect(_chip('Nurse'), findsOneWidget);

      await tester.tap(find.descendant(
        of: _professionField,
        matching: find.byTooltip(S.removeValue('Engineering & Core Sectors (all)')),
      ));
      await tester.pumpAndSettle();
      expect(_chip('Engineering & Core Sectors (all)'), findsNothing);

      await _openProfessionFilter(tester);
      await tester.tap(_check(S.allOf('IT & Software')));
      await tester.pump();
      final software = tester.widget<CheckboxListTile>(_check('Software Developer / Engineer'));
      expect(software.value, isFalse);
      expect(software.onChanged, isNotNull);
      await tester.tap(_check('Software Developer / Engineer'));
      await tester.tap(find.text(S.done));
      await tester.pumpAndSettle();
      expect(_chip('Software Developer / Engineer'), findsOneWidget);

      final f = await host.apply(tester);
      expect(f.professionGroupIds, isEmpty);
      expect(f.professionIds, {202, 101});
      expect(f.toQuery().containsKey('profession_group_id'), isFalse);
      expect(tester.takeException(), isNull);
    });

    testWidgets('saved choices that no longer exist are dropped silently', (tester) async {
      _phone(tester);
      final host = _Host();
      await host.openFilters(
        tester,
        const BrowseFilters(professionIds: {201, 555}, professionGroupIds: {2, 77}, communityIds: {1}),
      );
      await _showProfessionField(tester);
      expect(_chip('Medical & Healthcare (all)'), findsOneWidget);
      expect(_chip('Doctor / Physician'), findsOneWidget);
      final f = await host.apply(tester);
      expect(f.professionIds, {201});
      expect(f.professionGroupIds, {2});
      expect(f.communityIds, {1});
      expect(tester.takeException(), isNull);
    });

    testWidgets('an older server (no headings): the plain profession filter, no profession_group_id',
        (tester) async {
      _phone(tester);
      final host = _Host(masters: mastersJson());
      await host.openFilters(tester, const BrowseFilters(professionGroupIds: {1}));
      final plain = find.byWidgetPredicate((w) => w is FilterChoiceGroup && w.title == S.profession);
      final list = find.descendant(of: find.byType(FilterSheet), matching: find.byType(Scrollable)).first;
      await tester.scrollUntilVisible(plain, 200, scrollable: list);
      expect(find.widgetWithText(FilterChip, 'Software Engineer'), findsOneWidget);
      expect(_professionField, findsNothing);
      final f = await host.apply(tester);
      expect(f.professionGroupIds, isEmpty, reason: 'no heading exists on that server');
      expect(tester.takeException(), isNull);
    });
  });

  // ================================================================== display

  group('display: profession.label everywhere, never overflowing', () {
    const longLabel = 'Finance, Banking & Accounting › Financial Analyst / Investment Banker';
    Map<String, dynamic> withLong() => {
          ...publicProfileJson(),
          'profession': {
            'id': 406,
            'name': 'Financial Analyst / Investment Banker',
            'group': {'id': 4, 'name': 'Finance, Banking & Accounting'},
            'label': longLabel,
          },
        };

    /// Both cards, the fact tiles and the career card, every line filled.
    Future<void> pumpAll(WidgetTester tester, {double textScale = 1, bool interested = false}) async {
      final host = _Host();
      final p = Profile.fromJson({...withLong(), 'is_nri': true, 'nri_country': {'id': 5, 'name': 'United States'}});
      final guest = Profile.fromJson({
        'id': 31,
        'gender': 'groom',
        'age': 30,
        'community': {'id': 1, 'name': 'Kamma'},
        'subcaste': {'id': 9, 'name': 'Chowdary'},
        'profession': withLong()['profession'],
        'income_text': '18 LPA',
        'locked': true,
      });
      await tester.pumpWidget(host.wrap(MediaQuery.withClampedTextScaling(
        minScaleFactor: textScale,
        maxScaleFactor: textScale,
        child: Scaffold(
          // Everything built at once (a ListView would leave the last card unbuilt).
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ProfileCard(profile: p, onTap: () {}, interested: interested),
                GuestProfileCard(profile: guest, onTap: () {}),
                ProfileFactGrid(profile: p),
                ProfilePublicCards(profile: p),
              ],
            ),
          ),
        ),
      )));
      await tester.pumpAndSettle();
    }

    int cardLines(WidgetTester tester, Type card) => tester
        .widget<Text>(find.descendant(of: find.byType(card), matching: find.text(longLabel)))
        .maxLines!;

    testWidgets('cards, the fact tiles and the career card on a 320 dp phone', (tester) async {
      _phone(tester, size: const Size(960, 1900));
      await pumpAll(tester);
      // Card ×2, a fact tile, the career card's row.
      expect(find.text(longLabel), findsNWidgets(4));
      expect(find.text('Financial Analyst / Investment Banker'), findsNothing);
      // The cards have a line to spare at the normal text size: the label wraps once.
      expect(cardLines(tester, ProfileCard), 2);
      expect(cardLines(tester, GuestProfileCard), 2);
      // At a glance: the profession has a row of its own (288 dp wide), the
      // other facts stay two to a row.
      final job = find.ancestor(of: find.text(longLabel), matching: find.byType(FactTile));
      expect(tester.getSize(job).width, 288);
      final height = find.ancestor(of: find.text(S.height), matching: find.byType(FactTile));
      expect(tester.getSize(height).width, lessThan(144));
      expect(tester.getTopLeft(height).dy, lessThan(tester.getTopLeft(job).dy), reason: 'in its place');
      expect(tester.takeException(), isNull);

      // The same on a 360 dp phone.
      _phone(tester);
      await pumpAll(tester);
      expect(tester.takeException(), isNull);
    });

    testWidgets('less room (an Interested chip, larger text): one line ending in "…", never an overflow',
        (tester) async {
      _phone(tester);
      // (From ×1.2 the fixed-height card overflows anyway — it did before
      // the headings too.)
      for (final (scale, interested) in [(1.0, true), (1.1, false), (1.15, false)]) {
        await pumpAll(tester, textScale: scale, interested: interested);
        expect(tester.takeException(), isNull, reason: 'text ×$scale, interested: $interested');
        expect([1, 2], contains(cardLines(tester, ProfileCard)));
      }
      // Too little room left for a second line.
      await pumpAll(tester, textScale: 1.1);
      expect(cardLines(tester, ProfileCard), 1);
    });
  });
}
