// Frames of the REAL app for the explainer video (store/explainer/README.md).
//
//   flutter test test/store_screenshots_test.dart --dart-define=EXPLAINER=true
//
// writes 1080×2340 PNGs (typing, toggles and scrolling as numbered frames) and
// shots.json (where the fields, buttons and cards are, in logical pixels) to
// ../store/explainer/build/shots/matrimony/. Skipped in a normal `flutter test`.
//
// The people are AI-generated faces of nobody (store/explainer/assets/faces),
// the names and numbers are invented; "555…" numbers cannot be dialled.

part of 'store_screenshots_test.dart';

const _explainer = bool.fromEnvironment('EXPLAINER');

const _exLogical = Size(360, 780);
const _exTop = 34.0;
const _exBottom = 14.0;
final _exOut = Directory('../store/explainer/build/shots/matrimony');
const _exFaces = '../store/explainer/assets/faces';

const _exAgentPhone = '5550112233';

/// An access approved just now (SPEC §9.26).
final _exOpenUntil =
    DateTime.now().add(const Duration(days: AppConfig.accessDays)).toUtc().toIso8601String();
const _exFamilyPhone = '5550123456';

// ----------------------------------------------------------------------- data

/// Photo id → face file.
const _exFaceOf = {
  101: 'g1', 1011: 'g1', 1012: 'g1', //
  102: 'g2', 103: 'g3', 104: 'g4', 105: 'g5',
  77: 'b1', 771: 'b1', 772: 'b1', //
  201: 'b2', 202: 'b3', 203: 'b4', 204: 'b5',
};

const _exIncome = {101: '24 LPA', 102: '55 LPA', 103: '14 LPA', 104: '20 LPA', 105: '38 LPA', 201: '12 LPA', 202: '18 LPA', 203: '9 LPA', 204: '22 LPA'};

const _exBrides = [
  _Person(
    id: 201,
    name: 'Harika Rao',
    gender: 'bride',
    dob: '2000-01-30',
    age: 26,
    heightCm: 160,
    community: 6,
    education: 'MBA',
    profession: 'Software Developer / Engineer',
    heading: 1,
    country: 'India',
    palette: 0,
  ),
  _Person(
    id: 202,
    name: 'Divya Sree',
    gender: 'bride',
    dob: '2001-06-18',
    age: 25,
    heightCm: 158,
    community: 2,
    education: 'MBBS',
    profession: 'Doctor / Physician',
    heading: 2,
    country: 'India',
    palette: 0,
  ),
  _Person(
    id: 204,
    name: 'Kavya Gowda',
    gender: 'bride',
    dob: '1999-09-25',
    age: 27,
    heightCm: 165,
    community: 4,
    education: 'CA',
    profession: 'Chartered Accountant (CA)',
    heading: 4,
    country: 'India',
    palette: 0,
  ),
];

Map<String, dynamic> _exMasters() => {
      ..._masters(),
      'religions': [_ref(1, 'Hindu')],
      'languages': [_ref(1, 'Telugu'), _ref(2, 'Kannada'), _ref(3, 'English'), _ref(4, 'Hindi')],
      'food_habits': [_ref(1, 'Vegetarian'), _ref(2, 'Non-vegetarian')],
      'complexions': [_ref(1, 'Fair'), _ref(2, 'Wheatish')],
      'occupation_types': [_ref(1, 'Private job'), _ref(2, 'Government job'), _ref(3, 'Business')],
      'zodiac_signs': [
        {'id': 1, 'english_name': 'Pisces', 'indian_name': 'Meena'},
        {'id': 5, 'english_name': 'Leo', 'indian_name': 'Simha'},
      ],
      'nakshatrams': [_ref(10, 'Magha'), _ref(25, 'Revati')],
    };

Map<String, dynamic> _exAgent({int id = 3, String name = 'Ramesh Gowda', String agency = 'Sri Sai Marriage Bureau', String city = 'Mysuru', String code = 'KA3B', int live = 24}) => {
      'id': id,
      'full_name': name,
      'agency_name': agency,
      'city': city,
      'phone': _exAgentPhone,
      'agent_code': code,
      'communities': [_community(1), _community(2), _community(4)],
      'live_clients': live,
      'match': 'city',
    };

/// The account at each point of the story.
Map<String, dynamic> _exMe({required String status, bool profile = false, bool agent = false, bool paid = false}) {
  final full = status == 'active' && paid;
  final base = _meJson();
  final mine = (base['profiles'] as List).first as Map<String, dynamic>;
  return {
    ...base,
    'status': status,
    'approved_at': full ? '2026-12-08T09:00:00.000Z' : null,
    'customer_code': agent ? 'GN-KA3B-A014' : null,
    'agent': agent ? _exAgent() : null,
    'profile_id': profile ? _myProfileId : null,
    'has_profile': profile,
    'access': full ? 'full' : 'guest',
    'profiles': [
      if (profile)
        {
          ...mine,
          'paid': paid,
          'paid_at': paid ? '2026-12-07T10:30:00.000Z' : null,
          'visibility': full ? 'live' : 'unpaid',
          'status': full ? 'active' : 'hidden',
          'profile_code': agent ? 'GN-KA3B-A014' : null,
        },
    ],
    'unlock': {'agent_linked': agent, 'profile_registered': profile, 'paid': paid, 'approved': full},
  };
}

class _ExApi extends _DemoApi {
  bool guest = true;

  /// none → pending → granted: how far the interest in [_detailId] went.
  String interest = 'none';

  Map<String, dynamic> _full(_Person p) => {...p.json(), 'income_text': _exIncome[p.id]};

  Map<String, dynamic> _teaser(_Person p) => {..._full(p), 'full_name': null, 'locked': true};

  Map<String, dynamic> _interestJson(String status) => {
        'id': 32,
        'status': status,
        'created_at': '2026-12-10T18:30:00.000Z',
        if (status == 'accepted') 'decided_at': '2026-12-12T09:00:00.000Z',
        if (status == 'accepted') 'access_expires_at': _exOpenUntil,
        if (status == 'accepted') 'days_left': AppConfig.accessDays,
        'profile': _grooms.first.summary(),
        'from_profile': {'id': _myProfileId, 'full_name': 'Lakshmi Sravani', 'gender': 'bride'},
      };

  @override
  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async {
    if (path == '/masters') return _exMasters();
    if (path == '/customer/profiles') {
      final mixed = [_grooms[0], _exBrides[0], _grooms[1], _exBrides[1], _grooms[2], _exBrides[2], _grooms[3]];
      return {
        'profiles': guest ? [for (final p in mixed) _teaser(p)] : [for (final g in _grooms) _full(g)],
        'total': guest ? 0 : 48,
        'page': 1,
        'access': guest ? 'guest' : 'full',
        'gender': guest ? null : 'groom',
        // With her profile added, a bride's family sees grooms only (SPEC §9.27 F).
        'gender_locked': !guest,
      };
    }
    if (path == '/customer/profiles/$_detailId') {
      final j = {..._detailJson(), 'gothram': null};
      if (interest == 'pending') j['interest'] = _interestJson('pending');
      if (interest == 'granted') {
        j.addAll({
          'interest': _interestJson('accepted'),
          'contact_access': 'granted',
          'access_expires_at': _exOpenUntil,
          'city': 'Nellore',
          'state': 'Andhra Pradesh',
          'father_name': 'Venkata Reddy',
          'father_occupation': 'School headmaster',
          'mother_name': 'Sujatha',
          'contact_name': 'Venkata Reddy',
          'contact_phone': _exFamilyPhone,
        });
      }
      return {'profile': j};
    }
    if (path == '/customer/interests') {
      return {
        'interests': [
          if (interest == 'granted') _interestJson('accepted'),
          if (interest == 'pending') _interestJson('pending'),
        ],
      };
    }
    if (path == '/customer/agents') {
      return {
        'agents': [
          _exAgent(),
          _exAgent(id: 4, name: 'Lakshmi Devi', agency: 'Kalyana Mithra Matrimony', city: 'Bengaluru', code: 'KA7C', live: 18),
          _exAgent(id: 5, name: 'Suresh Reddy', agency: 'Sri Vari Marriage Bureau', city: 'Ballari', code: 'KA2F', live: 31),
        ],
      };
    }
    if (path == '/customer/agents/recommended') {
      return {
        'agents': [
          _exAgent(),
          _exAgent(id: 4, name: 'Lakshmi Devi', agency: 'Kalyana Mithra Matrimony', city: 'Bengaluru', code: 'KA7C', live: 18),
        ],
        'based_on': {'community': _community(1), 'city': 'Mysuru', 'state': 'Karnataka'},
      };
    }
    if (path == '/customer/notifications') return {'action_count': 0, 'items': []};
    return super.get(path, query: query);
  }

  @override
  Future<Map<String, dynamic>> post(String path, {Object? body}) async {
    if (path.contains('interest')) {
      interest = 'pending';
      return {'interest': _interestJson('pending')};
    }
    return super.post(path, body: body);
  }
}

class _ExAuth extends _DemoAuth {
  _ExAuth(super.c, super.api);

  Customer? now;

  @override
  AuthPhase get phase => now == null ? AuthPhase.loggedOut : AuthPhase.loggedIn;

  @override
  Customer? get customer => now;

  @override
  AgentCard? get agent => now?.agent;

  void become(Map<String, dynamic>? json) {
    now = json == null ? null : Customer.fromJson(json);
    notifyListeners();
  }

  /// "Verifying…" for as long as the camera rolls.
  @override
  Future<OtpVerifyResult> verifyOtp({required String phone, required String code, required OtpPurpose purpose}) =>
      Completer<OtpVerifyResult>().future;
}

// --------------------------------------------------------------------- camera

class _Camera {
  _Camera(this.tester);

  final WidgetTester tester;
  final key = GlobalKey();
  final nav = GlobalKey<NavigatorState>();
  final homeTab = HomeTab();
  final api = _ExApi();
  late final auth = _ExAuth(null, api);
  late final profiles = ProfileService(api);
  final rects = <String, Map<String, List<double>>>{};

  Widget app(Widget home) => RepaintBoundary(
        key: key,
        child: MultiProvider(
          key: UniqueKey(),
          providers: [
            Provider<ApiClient>.value(value: api),
            Provider<CustomerAuthService>.value(value: CustomerAuthService(api)),
            Provider<ProfileService>.value(value: profiles),
            Provider<AgentsService>.value(value: AgentsService(api)),
            Provider<PaymentService>.value(value: PaymentService(api)),
            Provider<PhoneAuthGateway>.value(value: _NoPhoneAuth()),
            Provider<RazorpayGateway>.value(value: _NoRazorpay()),
            Provider<UpiLauncher>.value(value: _NoUpi()),
            Provider<LinkLauncher>.value(value: _NoLinks()),
            ChangeNotifierProvider<HomeTab>.value(value: homeTab),
            ChangeNotifierProvider<MastersState>(create: (_) => MastersState(profiles)),
            ChangeNotifierProvider<AuthState>.value(value: auth),
            ChangeNotifierProvider<BrowseState>(create: (_) => BrowseState(profiles)),
            ChangeNotifierProvider<InterestsState>(create: (_) => InterestsState(profiles)),
            ChangeNotifierProvider<NotificationsState>(create: (_) => NotificationsState(api)),
          ],
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: AppTheme.light(),
            navigatorKey: nav,
            home: home,
          ),
        ),
      );

  Future<void> settle([int frames = 14]) async {
    for (var i = 0; i < frames; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> open(Widget home) async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(app(home));
    await settle();
    await images();
  }

  Future<void> push(Widget screen) async {
    nav.currentState!.push(MaterialPageRoute(builder: (_) => screen));
    await settle();
    await images();
  }

  /// Every picture on screen decoded (real async), then painted again.
  Future<void> images() async {
    await tester.runAsync(() async {
      for (final element in find.byType(Image).evaluate()) {
        await precacheImage((element.widget as Image).image, element);
      }
    });
    await settle(3);
  }

  List<double>? rectOf(Finder f) {
    if (f.evaluate().isEmpty) return null;
    final r = tester.getRect(f.first);
    return [r.left, r.top, r.width, r.height].map((v) => double.parse(v.toStringAsFixed(1))).toList();
  }

  /// One frame as it is now.
  Future<void> snap(String name, {Map<String, Finder> mark = const {}}) async {
    expect(tester.takeException(), isNull, reason: name);
    rects[name] = {
      for (final e in mark.entries)
        if (rectOf(e.value) case final r?) e.key: r else e.key: <double>[],
    };
    for (final e in rects[name]!.entries.where((e) => e.value.isEmpty)) {
      // ignore: avoid_print
      print('explainer: $name — "${e.key}" not on screen');
    }
    await tester.runAsync(() async {
      final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 3);
      final png = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      await File('${_exOut.path}/$name.png').writeAsBytes(png!.buffer.asUint8List());
    });
  }

  String _n(int i) => i.toString().padLeft(3, '0');

  /// Types [text] into [field], one frame per letter (frame 0 is empty).
  Future<void> type(String name, Finder field, String text, {Map<String, Finder> mark = const {}, int step = 1}) async {
    await tester.tap(field);
    await settle(4);
    var frame = 0;
    for (var i = 0; i <= text.length; i += step) {
      await tester.enterText(field, text.substring(0, i));
      await tester.pump(const Duration(milliseconds: 60));
      await tester.pump(const Duration(milliseconds: 200));
      await snap('${name}_${_n(frame++)}', mark: frame == 1 ? mark : const {});
    }
  }

  /// Scrolls from where it is by [by] pixels over [frames] frames.
  Future<void> scroll(String name, ScrollPosition position, double by, int frames) async {
    final from = position.pixels;
    for (var i = 0; i <= frames; i++) {
      final t = i / frames;
      final eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) * (2 - 2 * t) / 2;
      position.jumpTo((from + by * eased).clamp(0, position.maxScrollExtent));
      await tester.pump(const Duration(milliseconds: 16));
      await snap('${name}_${_n(i)}');
    }
  }

  /// Taps [f] and films the next [frames] × 24 ms.
  Future<void> tapFilmed(String name, Finder f, {int frames = 14, Map<String, Finder> mark = const {}}) async {
    await snap('${name}_000', mark: mark);
    await tester.tap(f);
    for (var i = 1; i <= frames; i++) {
      await tester.pump(const Duration(milliseconds: 24));
      await snap('${name}_${_n(i)}');
    }
    await settle(6);
    await snap('${name}_${_n(frames + 1)}');
  }

  Future<void> save() async => File('${_exOut.path}/shots.json')
      .writeAsStringSync(const JsonEncoder.withIndent(' ').convert(rects));
}

Finder _exScrollable() =>
    find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down);

void explainerShots() {
  testWidgets('explainer frames → store/explainer/build/shots/matrimony', (tester) async {
    tester.view.physicalSize = _exLogical * _ratio;
    tester.view.devicePixelRatio = _ratio;
    tester.view.padding = const FakeViewPadding(top: _exTop * _ratio, bottom: _exBottom * _ratio);
    tester.view.viewPadding = const FakeViewPadding(top: _exTop * _ratio, bottom: _exBottom * _ratio);
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues({});
    debugDisableShadows = false;
    _exOut.createSync(recursive: true);

    final photos = (await tester.runAsync(() async {
      await _loadFonts();
      final p = {
        for (final e in _exFaceOf.entries)
          ApiClient.absoluteUrl('/api/customer/photos/${e.key}'):
              MemoryImage(File('$_exFaces/${e.value}.jpg').readAsBytesSync()),
      };
      await _precache(p.values);
      return p;
    }))!;
    AuthedPhoto.debugImageOverride = (url) => photos[url] ?? photos.values.first;

    final c = _Camera(tester);
    Finder field(String label) => find.widgetWithText(TextFormField, label);
    Finder button(String label) => find.widgetWithText(FilledButton, label);

    Future<void> pick(String label, String option) async {
      final f = find.text(label);
      await tester.ensureVisible(f.first);
      await c.settle(3);
      await tester.tap(f.first);
      await c.settle(6);
      await tester.tap(find.text(option).last);
      await c.settle(6);
      final done = button(S.done);
      if (done.evaluate().isNotEmpty) {
        await tester.tap(done);
        await c.settle(6);
      }
    }

    ScrollPosition detailScroll() => tester
        .state<ScrollableState>(find.descendant(of: find.byType(ProfileDetailScreen), matching: _exScrollable()).first)
        .position;
    ScrollPosition formScroll() => tester.stateList<ScrollableState>(_exScrollable()).first.position;

    try {
      // 1 — the mobile number, then the one-time code.
      await c.open(const PhoneScreen(purpose: OtpPurpose.signup));
      await c.type('phone', find.byType(TextFormField).first, '9876543210', mark: {
        'field': find.byType(TextFormField).first,
        'button': find.byType(FilledButton).first,
      });
      await c.open(const OtpScreen(
        phone: '9876543210',
        initial: OtpSent(mock: false, retryAfter: 30),
        purpose: OtpPurpose.signup,
      ));
      await c.type('otp', find.byType(TextFormField).first, '482915', mark: {
        'field': find.byType(TextFormField).first,
        'button': find.byType(FilledButton).first,
      });

      // 2 — looking around as a guest.
      c.auth.become(_exMe(status: 'guest'));
      c.api.guest = true;
      await c.open(const HomeShell());
      await c.snap('guest', mark: {
        for (var i = 0; i < 3; i++) 'card$i': find.byType(GuestProfileCard).at(i),
      });
      await c.scroll('guest_scroll', tester.state<ScrollableState>(_exScrollable().first).position, 486, 40);

      // 3 — one profile in four steps.
      await c.push(const ProfileFormScreen());
      final header = find.byType(StepHeader);
      await c.type('form1', field('${S.fullName} *'), 'Lakshmi Sravani', mark: {
        'header': header,
        'name': field('${S.fullName} *'),
      });
      FocusManager.instance.primaryFocus?.unfocus();
      await c.settle(4);
      await tester.tap(find.text(S.bride).first);
      await c.settle(4);
      await c.snap('form1_bride', mark: {'header': header});
      try {
        await tester.ensureVisible(find.text('${S.dob} *').first);
        await c.settle(3);
        await tester.tap(find.text('${S.dob} *').first);
        await c.settle(6);
        await tester.tap(find.text('OK').last);
        await c.settle(6);
        await pick('${S.community} *', 'Reddy');
        formScroll().jumpTo(0);
        await c.settle(4);
        await c.snap('form1_done', mark: {'header': header, 'next': find.byType(FilledButton).last});
        await tester.tap(find.text(S.next).last);
        await c.settle(6);
        await c.snap('form2', mark: {'header': header, 'next': find.byType(FilledButton).last});
        await pick(S.highestQualification, 'M.Tech');
        await c.snap('form2_done', mark: {'header': header, 'next': find.byType(FilledButton).last});
        await tester.tap(find.text(S.next).last);
        await c.settle(6);
        await pick(S.nakshatram, 'Revati');
        await c.snap('form3_done', mark: {'header': header, 'next': find.byType(FilledButton).last});
        await tester.tap(find.text(S.next).last);
        await c.settle(6);
        await c.snap('form4', mark: {'header': header, 'next': find.byType(FilledButton).last});
      } catch (e) {
        // ignore: avoid_print
        print('explainer: form stopped — $e');
        tester.takeException();
        await c.snap('form_problem');
      }

      // 4 — privacy: three switches, filmed.
      await c.open(PrivacyScreen(profile: Profile.fromJson({..._ownJson(), 'hidden_fields': <String>[]})));
      final privacyList = find.byType(Scrollable).last;
      await c.snap('privacy');
      for (final (key, label) in [('name', 'Name'), ('income', 'Income / package'), ('star', 'Star & Rasi')]) {
        final tile = find.widgetWithText(SwitchListTile, label);
        await tester.scrollUntilVisible(tile, 200, scrollable: privacyList);
        await Scrollable.ensureVisible(tester.element(tile), alignment: 0.45);
        await c.settle(4);
        await c.tapFilmed('privacy_$key', tile, mark: {'tile': tile});
      }

      // 5 — choose an agent in the directory; approval or a gift code; live. The
      // video names no prices, so the publish screen itself (its "Payment" step)
      // is filmed only for the two cards that lift out of it.
      c.auth.become(_exMe(status: 'guest', profile: true));
      await c.open(const ChangeAgentScreen(link: true));
      final first = find.ancestor(of: find.text('Ramesh Gowda'), matching: find.byType(Card));
      await tester.ensureVisible(first.first);
      await Scrollable.ensureVisible(tester.element(first.first), alignment: 0.18);
      await c.settle(4);
      await c.snap('agents', mark: {'card': first});
      await tester.tap(find.text('Ramesh Gowda').first);
      await c.settle(8);
      await c.snap('agents_dialog', mark: {
        'dialog': find.descendant(of: find.byType(Dialog), matching: find.byType(Material)).first,
        'choose': find.widgetWithText(FilledButton, S.choose),
      });
      await c.open(const PublishScreen());
      final giftField = find.descendant(of: find.byType(GiftCodeForm), matching: find.byType(TextField)).first;
      await Scrollable.ensureVisible(tester.element(giftField), alignment: 0.45);
      await c.settle(3);
      await c.type('gift', giftField, 'WB-K7M2QX', mark: {'field': giftField, 'apply': find.text(S.giftCodeApply)});
      c.auth.become(_exMe(status: 'pending', profile: true, agent: true, paid: true));
      await c.open(const PublishScreen());
      await c.snap('publish_wait', mark: {'notice': find.byType(NoticeCard)});
      c.auth.become(_exMe(status: 'active', profile: true, agent: true, paid: true));
      await c.open(const PublishScreen());
      await c.snap('live');

      // 6 — full access: browse, filters, one profile, interested.
      c.api.guest = false;
      await c.open(const HomeShell());
      await c.snap('browse', mark: {
        'filters': find.byIcon(Icons.tune_rounded),
        'card0': find.byType(ProfileCard).first,
        'card1': find.byType(ProfileCard).at(1),
      });
      await c.scroll('browse_scroll', tester.state<ScrollableState>(_exScrollable().first).position, 380, 30);
      await tester.tap(find.byIcon(Icons.tune_rounded));
      await c.settle(8);
      final sliders = find.byType(RangeSlider);
      final r = tester.getRect(sliders.first);
      double x(double age) => r.left + 24 + (r.width - 48) * (age - 18) / 52;
      await c.snap('filters_000', mark: {'age': sliders.first});
      var g = await tester.startGesture(Offset(x(18), r.center.dy));
      for (var i = 1; i <= 8; i++) {
        await g.moveTo(Offset(x(18 + i * 1.12), r.center.dy));
        await tester.pump(const Duration(milliseconds: 30));
        await c.snap('filters_${c._n(i)}');
      }
      await g.up();
      g = await tester.startGesture(Offset(x(70), r.center.dy));
      for (var i = 1; i <= 12; i++) {
        await g.moveTo(Offset(x(70 - i * 3.1), r.center.dy));
        await tester.pump(const Duration(milliseconds: 30));
        await c.snap('filters_${c._n(8 + i)}');
      }
      await g.up();
      await c.settle(4);
      await c.snap('filters_021');
      _exNav(c).pop();
      await c.settle(6);

      await c.push(const ProfileDetailScreen(profileId: _detailId));
      final interested = find.text(S.imInterested);
      await c.snap('detail', mark: {
        'button': find.ancestor(of: interested, matching: find.byWidgetPredicate((w) => w is FilledButton)),
      });
      await c.scroll('detail_scroll', detailScroll(), 300, 30);
      c.api.interest = 'pending';
      _exNav(c).pop();
      await c.settle(6);
      await c.push(const ProfileDetailScreen(profileId: _detailId));
      await c.snap('detail_pending');
      _exNav(c).pop();
      await c.settle(6);

      // 7 — accepted: the details are open for 3 days.
      c.api.interest = 'granted';
      await c.open(const HomeShell());
      c.homeTab.value = HomeTab.interested;
      await c.settle(6);
      await c.images();
      await c.snap('interests', mark: {'card': find.byType(Card).first});
      await c.push(const ProfileDetailScreen(profileId: _detailId));
      final detail = detailScroll();
      detail.jumpTo(detail.maxScrollExtent);
      await c.settle(4);
      await c.snap('granted', mark: {
        for (final w in ['Contact person', 'Venkata Reddy', _exFamilyPhone, 'School headmaster', 'Nellore']) w: find.textContaining(w),
        'card': find.ancestor(of: find.textContaining(_exFamilyPhone), matching: find.byType(SurfaceCard)),
      });
    } finally {
      await c.save();
      await tester.pumpWidget(const SizedBox.shrink());
      AuthedPhoto.debugImageOverride = null;
      debugDisableShadows = true;
    }
  }, skip: !_explainer, timeout: const Timeout(Duration(minutes: 15)));
}

NavigatorState _exNav(_Camera c) => c.nav.currentState!;
