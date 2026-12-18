import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gandharva/models/customer.dart';
import 'package:gandharva/models/profile.dart';
import 'package:gandharva/services/api_client.dart';
import 'package:gandharva/services/customer_auth_service.dart';
import 'package:gandharva/services/payment_service.dart';
import 'package:gandharva/services/profile_service.dart';
import 'package:gandharva/state/auth_state.dart';
import 'package:gandharva/state/browse_state.dart';
import 'package:gandharva/state/home_tab.dart';
import 'package:gandharva/state/interests_state.dart';
import 'package:gandharva/state/masters_state.dart';
import 'package:gandharva/state/notifications_state.dart';
import 'package:gandharva/ui/screens/browse/browse_screen.dart';
import 'package:gandharva/ui/screens/home_shell.dart';
import 'package:gandharva/ui/strings.dart';
import 'package:gandharva/ui/theme.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'guest_mode_test.dart' show activeMeJson, guestMeJson, ownSummary;

// SPEC §9.27 F (v2.17 server, app 3.8.0): once a family has added its
// profile, Browse shows only the other gender — a groom's family brides, a
// bride's family grooms.

/// GET /customer/profiles as the server answers it.
Map<String, dynamic> pageJson({String? gender, bool locked = false, String access = 'guest', int count = 2}) => {
      'total': count,
      'page': 1,
      'limit': 20,
      'gender': gender,
      'gender_locked': locked,
      'access': access,
      'profiles': [
        for (var i = 0; i < count; i++)
          {
            'id': 100 + i,
            'gender': gender ?? (i.isEven ? 'bride' : 'groom'),
            'age': 25 + i,
            'community': {'id': 1, 'name': 'Kamma'},
            'occupation_type': {'id': 2, 'name': 'Government job'},
            'primary_photo_url': null,
            'locked': true,
          },
      ],
    };

/// The server's rule: with a profile only the other gender, else what the app asked for.
Map<String, dynamic> serverAnswer(Map<String, dynamic> query, String? ownGender) {
  if (ownGender != null) {
    return pageJson(gender: ownGender == 'bride' ? 'groom' : 'bride', locked: true);
  }
  return pageJson(gender: query['gender'] as String?);
}

/// `/customer/auth/me` of guest 24 with (or without) a profile of [gender].
Map<String, dynamic> meWithProfile(String? gender) => {
      ...guestMeJson(),
      'has_profile': gender != null,
      'profiles': [
        if (gender != null) ownSummary(80, 'Ravi', gender, 'payment_pending', paid: false),
      ],
    };

/// Answers GET /customer/profiles through [profiles] and records each query;
/// everything else is offline.
class _FakeApi extends ApiClient {
  final queries = <Map<String, dynamic>>[];
  FutureOr<Map<String, dynamic>> Function(Map<String, dynamic> query) profiles = (q) => serverAnswer(q, null);

  @override
  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async {
    if (path == '/customer/profiles') {
      final q = {...?query};
      queries.add(q);
      return profiles(q);
    }
    throw ApiException('network_error', 'offline');
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? body}) async => throw ApiException('network_error', 'offline');

  @override
  Future<String?> readToken() async => 'jwt';

  @override
  String? get tokenSync => 'jwt';
}

/// AuthState with a customer the test swaps ([setCustomer] notifies).
class _Auth extends AuthState {
  _Auth(this._c, ApiClient api) : super(api: api, auth: CustomerAuthService(api));

  Customer _c;

  @override
  Customer? get customer => _c;

  @override
  AgentCard? get agent => _c.agent;

  @override
  Future<bool> refresh() async => true;

  @override
  Future<void> refreshCustomer() async {}

  @override
  void setCustomer(Customer customer) {
    _c = customer;
    notifyListeners();
  }
}

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

final _lockedLabel = find.byKey(const ValueKey('browse-gender-locked'));
final _genderChips = find.byType(ChoiceChip);

void main() {
  // ================================================================ model

  group('ProfilePage.gender_locked', () {
    test('locked with the other gender', () {
      final page = ProfilePage.fromJson(pageJson(gender: 'bride', locked: true));
      expect(page.genderLocked, isTrue);
      expect(page.gender, 'bride');
      expect(page.isGuest, isTrue);
    });

    test('not locked: false, missing (older server), or without a gender', () {
      expect(ProfilePage.fromJson(pageJson(gender: 'groom')).genderLocked, isFalse);
      expect(ProfilePage.fromJson(pageJson(gender: 'groom')..remove('gender_locked')).genderLocked, isFalse);
      expect(ProfilePage.fromJson(pageJson(locked: true)).genderLocked, isFalse, reason: 'nothing to lock to');
      expect(ProfilePage.fromJson({...pageJson(gender: 'x'), 'gender_locked': true}).genderLocked, isFalse);
    });

    test('Customer.ownGender: the oldest profile\'s gender, paid or not', () {
      expect(Customer.fromJson(meWithProfile(null)).ownGender, isNull);
      expect(Customer.fromJson(meWithProfile('groom')).ownGender, 'groom');
      expect(Customer.fromJson(activeMeJson()).ownGender, 'bride');
      expect(Customer.fromJson({...guestMeJson(), 'profiles': [ownSummary(1, 'X', '', 'live')]}).ownGender, isNull);
    });

    test('the label', () {
      expect(S.showingGender('bride'), 'Showing brides');
      expect(S.showingGender('groom'), 'Showing grooms');
    });
  });

  // ================================================================ state

  group('BrowseState follows the lock (SPEC §9.27 F)', () {
    test('without a profile the Bride / Groom choice works as before', () async {
      final api = _FakeApi();
      final browse = BrowseState(ProfileService(api));
      await browse.ensureLoaded(24);
      expect(browse.genderLocked, isFalse);
      expect(browse.filters.gender, isNull);
      expect(api.queries.single.containsKey('gender'), isFalse);

      await browse.setGender('groom');
      expect(api.queries.last['gender'], 'groom');
      expect(browse.filters.gender, 'groom');
      expect(browse.genderLocked, isFalse);
    });

    test('locked: the page\'s gender wins over the one chosen, and the choice is ignored', () async {
      final api = _FakeApi();
      final browse = BrowseState(ProfileService(api));
      await browse.ensureLoaded(24);
      await browse.setGender('groom');
      expect(browse.filters.gender, 'groom');

      // The family added a groom's profile: the server sends brides only.
      api.profiles = (q) => serverAnswer(q, 'groom');
      await browse.refresh();
      expect(browse.genderLocked, isTrue);
      expect(browse.filters.gender, 'bride', reason: 'even though Groom was selected');
      expect(browse.profiles.every((p) => p.gender == 'bride'), isTrue);

      final before = api.queries.length;
      await browse.setGender('groom');
      await browse.setGender(null);
      expect(api.queries.length, before, reason: 'no choice while locked');
      expect(browse.filters.gender, 'bride');
    });

    test('syncOwnGender: records first, reloads only when my profile\'s gender changes', () async {
      final api = _FakeApi();
      final browse = BrowseState(ProfileService(api));
      String? own;
      api.profiles = (q) => serverAnswer(q, own);
      // Recorded before Browse loads (HomeShell does this first).
      await browse.syncOwnGender(24, null);
      expect(api.queries, isEmpty);
      await browse.ensureLoaded(24);
      expect(api.queries, hasLength(1));
      await browse.syncOwnGender(24, null);
      expect(api.queries, hasLength(1), reason: 'unchanged');

      // Added a bride's profile → grooms at once, then the server confirms.
      own = 'bride';
      final reload = browse.syncOwnGender(24, 'bride');
      expect(browse.genderLocked, isTrue, reason: 'shown before the answer');
      expect(browse.filters.gender, 'groom');
      await reload;
      expect(api.queries, hasLength(2));
      expect(browse.genderLocked, isTrue);
      expect(browse.filters.gender, 'groom');
      await browse.syncOwnGender(24, 'bride');
      expect(api.queries, hasLength(2));

      // Changed the profile to a groom → brides.
      own = 'groom';
      await browse.syncOwnGender(24, 'groom');
      expect(api.queries, hasLength(3));
      expect(browse.filters.gender, 'bride');

      // Deleted it → both again, no gender sent.
      own = null;
      await browse.syncOwnGender(24, null);
      expect(api.queries, hasLength(4));
      expect(api.queries.last.containsKey('gender'), isFalse);
      expect(browse.genderLocked, isFalse);
      expect(browse.filters.gender, isNull);
    });

    test('syncOwnGender for another customer (a new login) only records', () async {
      final api = _FakeApi();
      final browse = BrowseState(ProfileService(api));
      await browse.syncOwnGender(24, null);
      await browse.ensureLoaded(24);
      await browse.syncOwnGender(25, 'groom');
      expect(api.queries, hasLength(1));
    });

    test('an older answer still on its way is dropped', () async {
      final api = _FakeApi();
      final browse = BrowseState(ProfileService(api));
      final slow = Completer<Map<String, dynamic>>();
      api.profiles = (_) => slow.future;
      final first = browse.ensureLoaded(24);
      // My profile was added meanwhile: the reload answers first.
      api.profiles = (q) => serverAnswer(q, 'groom');
      await browse.syncOwnGender(24, null); // records (first call)
      final second = browse.refresh();
      await second;
      expect(browse.genderLocked, isTrue);
      slow.complete(pageJson(gender: 'groom'));
      await first;
      expect(browse.genderLocked, isTrue, reason: 'the stale unlocked answer does not win');
      expect(browse.filters.gender, 'bride');
      expect(browse.loading, isFalse);
    });
  });

  // ================================================================ screens

  group('Browse screen', () {
    Widget host(_FakeApi api, BrowseState browse, Customer customer) => MultiProvider(
          providers: [
            Provider<ApiClient>.value(value: api),
            Provider<ProfileService>.value(value: ProfileService(api)),
            Provider<PaymentService>.value(value: PaymentService(api)),
            ChangeNotifierProvider<AuthState>.value(value: _Auth(customer, api)),
            ChangeNotifierProvider<BrowseState>.value(value: browse),
          ],
          child: MaterialApp(theme: AppTheme.light(), home: const BrowseScreen()),
        );

    testWidgets('no profile yet: the Bride / Groom chips', (tester) async {
      await _phone(tester);
      final api = _FakeApi();
      final browse = BrowseState(ProfileService(api));
      await tester.pumpWidget(host(api, browse, Customer.fromJson(meWithProfile(null))));
      await _settle(tester);
      expect(_genderChips, findsNWidgets(2));
      expect(_lockedLabel, findsNothing);
      await tester.tap(find.text(S.groom));
      await _settle(tester);
      expect(api.queries.last['gender'], 'groom');
    });

    testWidgets('a groom\'s family (guest): "Showing brides", no chips', (tester) async {
      await _phone(tester);
      final api = _FakeApi()..profiles = (q) => serverAnswer(q, 'groom');
      final browse = BrowseState(ProfileService(api));
      await tester.pumpWidget(host(api, browse, Customer.fromJson(meWithProfile('groom'))));
      await _settle(tester);
      expect(_genderChips, findsNothing);
      expect(_lockedLabel, findsOneWidget);
      expect(find.text('Showing brides'), findsOneWidget);
      // The label is not a button.
      await tester.tap(_lockedLabel);
      await _settle(tester);
      expect(api.queries, hasLength(1));
      expect(tester.takeException(), isNull);
    });

    testWidgets('a bride\'s family with full access: "Showing grooms" under the search', (tester) async {
      await _phone(tester);
      final api = _FakeApi()..profiles = (_) => pageJson(gender: 'groom', locked: true, access: 'full', count: 0);
      final browse = BrowseState(ProfileService(api));
      await tester.pumpWidget(host(api, browse, Customer.fromJson(activeMeJson())));
      await _settle(tester);
      expect(find.text(S.searchHint), findsOneWidget);
      expect(_genderChips, findsNothing);
      expect(find.text('Showing grooms'), findsOneWidget);
    });
  });

  group('Home shell: adding / deleting my profile reloads Browse', () {
    testWidgets('no profile → chips; a groom\'s profile → brides only; deleted → chips again', (tester) async {
      await _phone(tester);
      SharedPreferences.setMockInitialValues({});
      final api = _FakeApi();
      String? own;
      api.profiles = (q) => serverAnswer(q, own);
      final profiles = ProfileService(api);
      final auth = _Auth(Customer.fromJson(meWithProfile(null)), api);
      final browse = BrowseState(profiles);
      await tester.pumpWidget(MultiProvider(
        providers: [
          Provider<ApiClient>.value(value: api),
          Provider<ProfileService>.value(value: profiles),
          Provider<PaymentService>.value(value: PaymentService(api)),
          ChangeNotifierProvider<HomeTab>(create: (_) => HomeTab()),
          ChangeNotifierProvider<MastersState>(create: (_) => MastersState(profiles)),
          ChangeNotifierProvider<AuthState>.value(value: auth),
          ChangeNotifierProvider<BrowseState>.value(value: browse),
          ChangeNotifierProvider<InterestsState>(create: (_) => InterestsState(profiles)),
          ChangeNotifierProvider<NotificationsState>(
            create: (_) => NotificationsState(api, fetch: () async => throw ApiException('network_error', 'offline')),
          ),
        ],
        child: MaterialApp(theme: AppTheme.light(), home: const HomeShell()),
      ));
      await _settle(tester);
      expect(api.queries, hasLength(1));
      expect(_genderChips, findsNWidgets(2));
      expect(_lockedLabel, findsNothing);

      // The family saves its (groom's) profile; the account refresh carries it.
      own = 'groom';
      auth.setCustomer(Customer.fromJson(meWithProfile('groom')));
      await _settle(tester);
      expect(api.queries, hasLength(2), reason: 'reloaded right away');
      expect(find.text('Showing brides'), findsOneWidget);
      expect(_genderChips, findsNothing);
      expect(browse.profiles.every((p) => p.gender == 'bride'), isTrue);

      // Another account refresh with the same profile: no reload.
      auth.setCustomer(Customer.fromJson(meWithProfile('groom')));
      await _settle(tester);
      expect(api.queries, hasLength(2));

      // Deleted: both again.
      own = null;
      auth.setCustomer(Customer.fromJson(meWithProfile(null)));
      await _settle(tester);
      expect(api.queries, hasLength(3));
      expect(api.queries.last.containsKey('gender'), isFalse);
      expect(_genderChips, findsNWidgets(2));
      expect(_lockedLabel, findsNothing);

      // Tear down (stops the notifications poller).
      await tester.pumpWidget(const SizedBox.shrink());
    });
  });
}
