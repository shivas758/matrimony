import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:matrimony_agents/models/agent.dart';
import 'package:matrimony_agents/models/master_data.dart';
import 'package:matrimony_agents/models/notifications.dart';
import 'package:matrimony_agents/models/payment.dart';
import 'package:matrimony_agents/services/admin_service.dart';
import 'package:matrimony_agents/services/api_client.dart';
import 'package:matrimony_agents/services/auth_service.dart';
import 'package:matrimony_agents/services/link_launcher.dart';
import 'package:matrimony_agents/services/profile_service.dart';
import 'package:matrimony_agents/state/auth_state.dart';
import 'package:matrimony_agents/state/home_nav.dart';
import 'package:matrimony_agents/state/masters_state.dart';
import 'package:matrimony_agents/state/store_config.dart';
import 'package:matrimony_agents/ui/screens/admin/admin_payments_screen.dart';
import 'package:matrimony_agents/ui/screens/community_payment_screen.dart';
import 'package:matrimony_agents/ui/screens/settings_screen.dart';
import 'package:matrimony_agents/ui/strings.dart';
import 'package:matrimony_agents/ui/theme.dart';
import 'package:matrimony_agents/ui/widgets/upi_payment.dart';
import 'package:provider/provider.dart';
import 'package:qr_flutter/qr_flutter.dart';

/// Release 3.8.0 (SPEC §9.27): the ₹1000 extra-community fee is paid with
/// PhonePe — in the WhatsApp APK and the Play Store build alike — and the
/// community is added as soon as PhonePe confirms the payment. Admins see
/// PhonePe payments (TEST while PhonePe runs on its test keys) without
/// approve / reject buttons.

// ---------------------------------------------------------------- wire shapes

const _checkoutUrl = 'https://mercury-uat.phonepe.com/transact/uat_v3?token=t0k3n';

Map<String, dynamic> _phonepePayment(String status, {bool test = true, int id = 3}) => {
  'id': id,
  'status': status,
  'provider': 'phonepe',
  'utr': null,
  'submitted_at': null,
  'reject_reason': null,
  'upi': null,
  'phonepe': {
    'checkout_url': status == 'created' ? _checkoutUrl : null,
    'expires_at': '2026-12-18T06:36:28.336Z',
    'environment': test ? 'SANDBOX' : 'PRODUCTION',
    'test': test,
  },
};

Map<String, dynamic> _request({
  Map<String, dynamic>? payment,
  String status = 'pending',
  int id = 31,
  String feeProvider = 'phonepe',
  String community = 'Brahmin',
}) => {
  'id': id,
  'status': status,
  'created_at': '2026-12-18T06:00:00.000Z',
  'decided_at': status == 'pending' ? null : '2026-12-18T06:17:46.000Z',
  'community_id': 4,
  'community_name': community,
  'fee_inr': 1000,
  'fee_provider': feeProvider,
  'payment': payment,
};

const _three = [
  {'id': 1, 'name': 'Reddy'},
  {'id': 2, 'name': 'Kamma'},
  {'id': 3, 'name': 'Kapu'},
];

MyCommunities _mine(
  List<Map<String, dynamic>> requests, {
  List<Map<String, dynamic>> communities = _three,
  String feeProvider = 'phonepe',
}) => MyCommunities.fromJson({
  'communities': communities,
  'requests': requests,
  'free_limit': 3,
  'extra_fee_inr': 1000,
  'fee_provider': feeProvider,
});

CommunityRequest _req(Map<String, dynamic> j) => CommunityRequest.fromJson(j);

CommunityPaymentCheck _check(String paymentStatus) => CommunityPaymentCheck.fromJson({
  'payment': _phonepePayment(paymentStatus),
  'community_request': _request(
    payment: _phonepePayment(paymentStatus),
    status: paymentStatus == 'paid' ? 'approved' : 'pending',
  ),
});

// ---------------------------------------------------------------- fakes

class _FakeProfiles extends ProfileService {
  _FakeProfiles() : super(ApiClient());

  @override
  Future<MasterData> masters() async => MasterData.fromJson({
    'communities': [
      ..._three,
      {'id': 4, 'name': 'Brahmin'},
    ],
    'professions': [],
    'educations': [],
    'marital_statuses': [],
    'zodiac_signs': [],
    'nakshatrams': [],
  });
}

class _FakeAuth extends AuthState {
  _FakeAuth(this.me, ProfileService profiles)
    : super(api: ApiClient(), auth: AuthService(ApiClient()), profiles: profiles);

  Agent? me;

  @override
  Agent? get agent => me;

  @override
  bool get isAdmin => me?.isAdmin ?? false;

  @override
  NotificationFeed get notifications => NotificationFeed.empty;

  @override
  Future<void> refreshAgent() async {}

  @override
  Future<void> refreshNotifications() async {}
}

class _FakeAccount extends MyAccountService {
  _FakeAccount(this.state) : super(ApiClient());

  MyCommunities state;
  CommunityRequest? nextRequest;
  final requested = <int>[];

  /// Answers for checkout, in turn (the last one repeats): a
  /// [CommunityRequest] or an [ApiException] to throw.
  List<Object> checkoutAnswers = [];
  final checkouts = <int>[];

  /// Answers for confirm, in turn (the last one repeats).
  List<Object> confirmAnswers = [];
  final confirms = <int>[];

  @override
  Future<MyCommunities> communities() async => state;

  @override
  Future<CommunityRequest> requestCommunity(int communityId) async {
    requested.add(communityId);
    return nextRequest!;
  }

  @override
  Future<CommunityRequest> startCommunityCheckout(int requestId) async {
    checkouts.add(requestId);
    final a = checkoutAnswers[(checkouts.length - 1).clamp(0, checkoutAnswers.length - 1)];
    if (a is ApiException) throw a;
    return a as CommunityRequest;
  }

  @override
  Future<CommunityPaymentCheck> confirmCommunityPayment(int paymentId) async {
    confirms.add(paymentId);
    final a = confirmAnswers[(confirms.length - 1).clamp(0, confirmAnswers.length - 1)];
    if (a is ApiException) throw a;
    return a as CommunityPaymentCheck;
  }
}

class _FakeCheckout implements CheckoutLauncher {
  final opened = <Uri>[];
  bool result = true;

  @override
  Future<bool> open(Uri uri) async {
    opened.add(uri);
    return result;
  }
}

class _FakeLauncher implements LinkLauncher {
  final launched = <Uri>[];

  @override
  Future<bool> launch(Uri uri) async {
    launched.add(uri);
    return true;
  }
}

class _FakeAdmin extends AdminService {
  _FakeAdmin() : super(ApiClient());

  Map<String, List<AdminPayment>> byStatus = {};
  final statuses = <String>[];

  @override
  Future<List<AdminPayment>> payments({String status = PaymentStatus.submitted}) async {
    statuses.add(status);
    return [...?byStatus[status]];
  }
}

Agent _agent({bool admin = false}) => Agent.fromJson({
  'id': 4,
  'full_name': 'Lakshmi Devi',
  'agency_name': 'Sri Lakshmi Marriage Bureau',
  'phone': '9000000004',
  'role': admin ? 'admin' : 'agent',
  'status': 'active',
  'communities': _three,
  'state': {'id': 1, 'name': 'Karnataka', 'code': 'KA'},
  'agent_code': 'KA1A',
});

class _World {
  _World({bool admin = false, MyCommunities? account, this.play = false})
    : account = _FakeAccount(account ?? _mine(const [])) {
    auth = _FakeAuth(_agent(admin: admin), profiles);
    masters = MastersState(profiles);
  }

  final bool play;
  final profiles = _FakeProfiles();
  final checkout = _FakeCheckout();
  final launcher = _FakeLauncher();
  final admin = _FakeAdmin();
  final _FakeAccount account;
  late final _FakeAuth auth;
  late final MastersState masters;

  Widget app(Widget home) => MultiProvider(
    providers: [
      Provider<ApiClient>(create: (_) => ApiClient()),
      Provider<ProfileService>.value(value: profiles),
      Provider<MyAccountService>.value(value: account),
      Provider<AdminService>.value(value: admin),
      Provider<LinkLauncher>.value(value: launcher),
      Provider<CheckoutLauncher>.value(value: checkout),
      Provider<StoreConfig>.value(value: StoreConfig(playStore: play)),
      ChangeNotifierProvider<HomeNav>(create: (_) => HomeNav()),
      ChangeNotifierProvider<MastersState>.value(value: masters),
      ChangeNotifierProvider<AuthState>.value(value: auth),
    ],
    child: MaterialApp(theme: AppTheme.light(), home: home),
  );
}

void _phone(WidgetTester tester, [Size size = const Size(360, 760)]) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Finder _button(String label) => find.widgetWithText(FilledButton, label);

Finder _inDialog(Finder matching) =>
    find.descendant(of: find.byType(AlertDialog), matching: matching);

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// The platform reports a lifecycle change, as Android does (the binding
/// fills in the steps between, e.g. resumed → inactive → hidden → paused).
Future<void> _lifecycle(AppLifecycleState state) async {
  final message = const StringCodec().encodeMessage(state.toString());
  await TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.handlePlatformMessage(
    'flutter/lifecycle',
    message,
    (_) {},
  );
}

/// The agent leaves for PhonePe's page and closes it again.
Future<void> _leaveAndReturn(WidgetTester tester) async {
  await _lifecycle(AppLifecycleState.paused);
  await _lifecycle(AppLifecycleState.resumed);
  await tester.pump();
}

final _payWithPhonepe = find.byKey(const ValueKey('phonepe-pay'));

void main() {
  // ---------------------------------------------------------------- models

  group('parsing (SPEC §9.27)', () {
    test('GET /my/communities: fee_provider, an approved PhonePe request (real sample)', () {
      final mine = MyCommunities.fromJson({
        'communities': [
          {'id': 1, 'name': 'Community A'},
        ],
        'requests': [
          {
            'id': 1,
            'status': 'approved',
            'created_at': '2026-12-18T06:00:00.000Z',
            'decided_at': '2026-12-18T06:17:46.000Z',
            'community_id': 4,
            'community_name': 'Community D',
            'fee_inr': 1000,
            'fee_provider': 'phonepe',
            'payment': {
              'id': 3,
              'status': 'paid',
              'provider': 'phonepe',
              'utr': null,
              'submitted_at': null,
              'reject_reason': null,
              'upi': null,
              'phonepe': {
                'checkout_url': null,
                'expires_at': '2026-12-18T06:36:28.336Z',
                'environment': 'SANDBOX',
                'test': true,
              },
            },
          },
        ],
        'free_limit': 3,
        'extra_fee_inr': 1000,
        'fee_provider': 'phonepe',
      });

      expect(mine.feeProvider, PaymentProvider.phonepe);
      expect(mine.paysWithPhonepe, isTrue);
      final r = mine.requests.single;
      expect(r.isApproved, isTrue);
      expect(r.feeProvider, 'phonepe');
      expect(r.paysWithPhonepe, isTrue);
      expect(r.needsPayment, isFalse);
      final p = r.payment!;
      expect(p.id, 3);
      expect(p.isPaid, isTrue);
      expect(p.provider, 'phonepe');
      expect(p.isPhonepe, isTrue);
      expect(p.isUpi, isFalse);
      expect(p.canSubmit, isFalse, reason: 'no UTR for PhonePe');
      expect(p.upi, isNull);
      expect(p.phonepe!.checkoutUrl, isNull);
      expect(p.phonepe!.expiresAt, DateTime.parse('2026-12-18T06:36:28.336Z').toLocal());
      expect(p.phonepe!.environment, 'SANDBOX');
      expect(p.phonepe!.test, isTrue);
      expect(p.isTestMode, isTrue);
    });

    test('which PhonePe requests still need paying', () {
      // A new fee request has no payment until its first checkout.
      final fresh = _req(_request());
      expect(fresh.paysWithPhonepe, isTrue);
      expect(fresh.payment, isNull);
      expect(fresh.needsPayment, isTrue);

      final open = _req(_request(payment: _phonepePayment('created')));
      expect(open.needsPayment, isTrue);
      expect(open.payment!.phonepe!.checkoutUrl, _checkoutUrl);
      expect(open.payment!.canSubmit, isFalse);

      expect(_req(_request(payment: _phonepePayment('failed'))).needsPayment, isTrue);

      // An older UPI payment waiting for an admin is not paid again.
      final underReview = _req(
        _request(
          payment: {
            'id': 2,
            'status': 'submitted',
            'provider': 'upi',
            'utr': '123456789012',
            'upi': null,
          },
        ),
      );
      expect(underReview.payment!.isUpi, isTrue);
      expect(underReview.needsPayment, isFalse);

      // UPI requests keep working; a free one has no provider.
      final upi = _req(
        _request(
          feeProvider: 'upi',
          payment: {'id': 5, 'status': 'created', 'provider': 'upi', 'upi': null},
        ),
      );
      expect(upi.paysWithPhonepe, isFalse);
      expect(upi.needsPayment, isTrue);
      expect(upi.payment!.canSubmit, isTrue);
      expect(_req({..._request(), 'fee_inr': 0, 'fee_provider': null}).paysWithPhonepe, isFalse);
      expect(_req({..._request(), 'fee_provider': null}).needsPayment, isFalse);

      // An older server: no fee_provider → UPI; no provider on a payment → UPI.
      expect(MyCommunities.fromJson(const {}).feeProvider, PaymentProvider.upi);
      expect(UpiPayment.fromJson(const {'id': 1, 'status': 'created'}).isUpi, isTrue);
    });

    test('PhonePe test mode, POST /my/payments/:id/confirm', () {
      expect(PhonepeInfo.fromJson(const {'environment': 'SANDBOX'}).isTestMode, isTrue);
      expect(PhonepeInfo.fromJson(const {'test': true}).isTestMode, isTrue);
      expect(
        PhonepeInfo.fromJson(const {'environment': 'PRODUCTION', 'test': false}).isTestMode,
        isFalse,
      );
      expect(PhonepeInfo.fromJsonOrNull(null), isNull);

      final paid = _check('paid');
      expect(paid.isPaid, isTrue);
      expect(paid.isFailed, isFalse);
      expect(paid.request!.isApproved, isTrue);
      expect(_check('failed').isFailed, isTrue);
      final open = _check('created');
      expect(open.isPaid, isFalse);
      expect(open.isFailed, isFalse);
      // The request approved is enough (the payment row may lag).
      expect(
        CommunityPaymentCheck.fromJson({
          'payment': _phonepePayment('created'),
          'community_request': _request(status: 'approved'),
        }).isPaid,
        isTrue,
      );
      expect(CommunityPaymentCheck.fromJson(const {}).isPaid, isFalse);
    });

    test('admin payment rows: PhonePe (real sample) and UPI', () {
      final p = AdminPayment.fromJson({
        'id': 3,
        'purpose': 'extra_community',
        'status': 'paid',
        'provider': 'phonepe',
        'test': true,
        'amount_inr': 1000,
        'utr': null,
        'order_id': 'WB-C1-mxslhx8p-2d7541',
        'transaction_id': 'OM2612181146285534509543',
        'paid_at': '2026-12-18T06:17:45.980Z',
        'note': null,
        'reference': 'WB3',
        'agent': {'id': 8, 'full_name': 'Suresh Kumar', 'phone': '9000000008', 'agent_code': 'AP3C'},
        'community': {'id': 4, 'name': 'Community D'},
      });
      expect(p.isPhonepe, isTrue);
      expect(p.test, isTrue);
      expect(p.orderId, 'WB-C1-mxslhx8p-2d7541');
      expect(p.transactionId, 'OM2612181146285534509543');
      expect(p.paidAt, DateTime.parse('2026-12-18T06:17:45.980Z').toLocal());
      expect(p.note, isNull);
      expect(p.utr, isNull);
      expect(p.canDecide, isFalse);

      final refund = AdminPayment.fromJson({
        'id': 4,
        'status': 'refund_due',
        'provider': 'phonepe',
        'note': 'Community request rejected — refund it',
      });
      expect(refund.isRefundDue, isTrue);
      expect(refund.note, 'Community request rejected — refund it');
      expect(refund.test, isFalse);

      // Only a submitted UPI payment is approved / rejected by hand.
      expect(
        AdminPayment.fromJson(const {'id': 5, 'status': 'submitted', 'provider': 'upi'}).canDecide,
        isTrue,
      );
      expect(AdminPayment.fromJson(const {'id': 6, 'status': 'submitted'}).canDecide, isTrue);
      expect(
        AdminPayment.fromJson(const {'id': 7, 'status': 'submitted', 'provider': 'phonepe'})
            .canDecide,
        isFalse,
      );
    });
  });

  // ---------------------------------------------------------------- the agent pays

  group('My communities: paying with PhonePe (SPEC §9.27 C)', () {
    testWidgets('4th community: warning → Pay with PhonePe → page → back → checking → added', (
      tester,
    ) async {
      _phone(tester);
      final w = _World();
      await w.masters.load();
      w.account.nextRequest = _req(_request());
      await tester.pumpWidget(w.app(const SettingsScreen()));
      await tester.pumpAndSettle();

      expect(find.text(S.freeCommunitiesNote(3, 1000)), findsOneWidget);
      await _tap(tester, find.widgetWithText(OutlinedButton, S.requestCommunity));
      // Paid with PhonePe: no admin step (SPEC §9.27 C).
      expect(find.text(S.requestCommunityNotePhonepe), findsOneWidget);
      expect(find.text(S.requestCommunityNote), findsNothing);
      await _tap(tester, find.widgetWithText(ListTile, 'Brahmin'));

      // Warned before anything is sent — added once PhonePe confirms, no admin step.
      expect(
        _inDialog(find.text('This is your 4th community: one-time fee ₹1000')),
        findsOneWidget,
      );
      expect(_inDialog(find.text(S.extraCommunityFeeBodyPhonepe(3))), findsOneWidget);
      expect(w.account.requested, isEmpty);
      await _tap(tester, _inDialog(_button(S.continueToPay)));
      expect(w.account.requested, [4]);

      // The pay step: PhonePe, no UPI pieces, no order yet.
      expect(find.byType(CommunityPaymentScreen), findsOneWidget);
      expect(find.text('One-time fee ₹1000 for Brahmin'), findsOneWidget);
      expect(find.text(S.phonepeSecure), findsOneWidget);
      expect(find.text('Pay ₹1000 with PhonePe'), findsOneWidget);
      expect(find.byType(UpiPayCard), findsNothing);
      expect(find.byType(QrImageView), findsNothing);
      expect(find.byType(UtrForm), findsNothing);
      expect(w.account.checkouts, isEmpty);

      w.account.checkoutAnswers = [_req(_request(payment: _phonepePayment('created')))];
      w.account.confirmAnswers = [_check('created'), _check('created'), _check('paid')];
      await _tap(tester, _payWithPhonepe);

      // The order's page opens over the app; test keys are said.
      expect(w.account.checkouts, [31]);
      expect(w.checkout.opened, [Uri.parse(_checkoutUrl)]);
      expect(find.text(S.phonepeWaiting), findsOneWidget);
      expect(find.text(S.phonepeTestMode), findsOneWidget);
      expect(w.account.confirms, isEmpty, reason: 'nothing asked while the page is open');

      // Closed: checked at once, then every 3 s while not confirmed.
      await _leaveAndReturn(tester);
      expect(find.text(S.phonepeChecking), findsOneWidget);
      expect(w.account.confirms, [3]);
      await tester.pump(const Duration(seconds: 3));
      expect(w.account.confirms, [3, 3]);
      expect(find.text(S.phonepeChecking), findsOneWidget);
      await tester.pump(const Duration(seconds: 3));
      await tester.pumpAndSettle();
      expect(w.account.confirms, [3, 3, 3]);

      expect(find.text(S.paymentReceived), findsOneWidget);
      expect(find.text('Brahmin is added to your communities'), findsOneWidget);
      expect(_payWithPhonepe, findsNothing);

      // Done → My communities reloads with the community in it.
      w.account.state = _mine(
        [_request(payment: _phonepePayment('paid'), status: 'approved')],
        communities: [
          ..._three,
          {'id': 4, 'name': 'Brahmin'},
        ],
      );
      await _tap(tester, _button(S.done));
      expect(find.byType(SettingsScreen), findsOneWidget);
      expect(find.widgetWithText(Chip, 'Brahmin'), findsOneWidget);
      expect(find.text(S.pendingRequests), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('not confirmed after the checks: Check again, then failed → Try again', (
      tester,
    ) async {
      _phone(tester);
      final w = _World();
      w.account.checkoutAnswers = [_req(_request(payment: _phonepePayment('created')))];
      w.account.confirmAnswers = [_check('created')];
      await tester.pumpWidget(
        w.app(
          CommunityPaymentScreen(
            request: _req(_request(payment: _phonepePayment('created'))),
            maxPolls: 2,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // An earlier, unfinished order: the screen starts at Pay.
      expect(find.text(S.phonepeTestMode), findsOneWidget);
      await _tap(tester, _payWithPhonepe);
      await _leaveAndReturn(tester);
      await tester.pump(const Duration(seconds: 3));
      await tester.pump(const Duration(seconds: 3));
      await tester.pumpAndSettle();
      expect(w.account.confirms, [3, 3, 3], reason: 'once, then maxPolls more');

      expect(find.text(S.phonepeNotConfirmed), findsOneWidget);
      expect(find.text(S.phonepeNotConfirmedBody), findsOneWidget);
      expect(_button(S.checkAgain), findsOneWidget);
      expect(find.widgetWithText(OutlinedButton, S.payWithPhonepeShort), findsOneWidget);

      // Check again asks once.
      await _tap(tester, _button(S.checkAgain));
      expect(w.account.confirms, hasLength(4));
      expect(find.text(S.phonepeNotConfirmed), findsOneWidget);

      // PhonePe says it did not go through → Try again = a new checkout.
      w.account.confirmAnswers = [_check('failed')];
      await _tap(tester, _button(S.checkAgain));
      expect(find.text(S.phonepeFailed), findsOneWidget);
      expect(find.text(S.phonepeFailedBody), findsOneWidget);
      await _tap(tester, find.text(S.tryAgain));
      expect(w.account.checkouts, hasLength(2));
      expect(w.checkout.opened, hasLength(2));
      expect(find.text(S.phonepeWaiting), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('a pay screen opened from a failed payment offers Try again', (tester) async {
      _phone(tester);
      final w = _World();
      await tester.pumpWidget(
        w.app(CommunityPaymentScreen(request: _req(_request(payment: _phonepePayment('failed'))))),
      );
      await tester.pumpAndSettle();
      expect(find.text(S.phonepeFailed), findsOneWidget);
      expect(find.text(S.tryAgain), findsOneWidget);
      expect(_payWithPhonepe, findsNothing);
    });

    testWidgets('only a real trip away counts; "I\'ve paid — check now" works too', (
      tester,
    ) async {
      _phone(tester);
      final w = _World();
      w.account.checkoutAnswers = [_req(_request(payment: _phonepePayment('created')))];
      w.account.confirmAnswers = [_check('paid')];
      await tester.pumpWidget(w.app(CommunityPaymentScreen(request: _req(_request()))));
      await tester.pumpAndSettle();
      expect(find.text(S.phonepeTestMode), findsNothing, reason: 'no order yet');

      await _tap(tester, _payWithPhonepe);
      // A flicker (inactive → resumed) is not the agent coming back.
      await _lifecycle(AppLifecycleState.inactive);
      await _lifecycle(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(w.account.confirms, isEmpty);
      expect(find.text(S.phonepeWaiting), findsOneWidget);

      await tester.tap(find.text(S.checkPayment));
      await tester.pump();
      await tester.pumpAndSettle();
      expect(w.account.confirms, [3]);
      expect(find.text(S.paymentReceived), findsOneWidget);

      // Coming back later checks nothing more.
      await _leaveAndReturn(tester);
      await tester.pumpAndSettle();
      expect(w.account.confirms, [3]);
    });

    testWidgets('an earlier order found paid at checkout: added at once, no page', (
      tester,
    ) async {
      _phone(tester);
      final w = _World();
      w.account.checkoutAnswers = [
        _req(_request(payment: _phonepePayment('paid'), status: 'approved')),
      ];
      await tester.pumpWidget(
        w.app(CommunityPaymentScreen(request: _req(_request(payment: _phonepePayment('created'))))),
      );
      await tester.pumpAndSettle();
      await _tap(tester, _payWithPhonepe);
      expect(w.checkout.opened, isEmpty);
      expect(find.text(S.paymentReceived), findsOneWidget);
      expect(find.text('Brahmin is added to your communities'), findsOneWidget);
    });

    testWidgets('the page cannot open; server errors are shown under the button', (tester) async {
      _phone(tester);
      final w = _World();
      w.account.checkoutAnswers = [_req(_request(payment: _phonepePayment('created')))];
      w.checkout.result = false;
      await tester.pumpWidget(w.app(CommunityPaymentScreen(request: _req(_request()))));
      await tester.pumpAndSettle();

      await _tap(tester, _payWithPhonepe);
      expect(w.checkout.opened, hasLength(1));
      expect(find.text(S.phonepeCannotOpen), findsOneWidget);
      expect(_payWithPhonepe, findsOneWidget);

      w.account.checkoutAnswers = [
        ApiException(
          'payment_under_review',
          'Your UPI payment for this community is being checked by an admin',
          status: 409,
        ),
      ];
      await _tap(tester, _payWithPhonepe);
      expect(
        find.text('Your UPI payment for this community is being checked by an admin'),
        findsOneWidget,
      );
      expect(w.checkout.opened, hasLength(1));
      expect(_payWithPhonepe, findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('pending rows: Pay ₹1000 (no order yet), Try again, UPI under review', (
      tester,
    ) async {
      _phone(tester, const Size(400, 1000));
      final w = _World(
        account: _mine([
          _request(),
          _request(id: 32, community: 'Vysya', payment: _phonepePayment('failed', id: 4)),
          _request(
            id: 33,
            community: 'Jain',
            payment: {
              'id': 2,
              'status': 'submitted',
              'provider': 'upi',
              'utr': '123456789012',
              'upi': null,
            },
          ),
        ]),
      );
      await tester.pumpWidget(w.app(const SettingsScreen()));
      await tester.pumpAndSettle();

      expect(find.text('Fee ₹1000 · ${S.notPaidYetPhonepe}'), findsOneWidget);
      expect(find.text(S.phonepeFailedShort), findsOneWidget);
      expect(find.text(S.paymentUnderVerification), findsOneWidget);
      expect(find.widgetWithText(FilledButton, S.payAmount(1000)), findsOneWidget);
      expect(find.widgetWithText(FilledButton, S.tryAgain), findsOneWidget);
      expect(find.widgetWithText(FilledButton, S.submitAgain), findsNothing);

      await _tap(tester, find.widgetWithText(FilledButton, S.payAmount(1000)));
      expect(find.byType(CommunityPaymentScreen), findsOneWidget);
      expect(_payWithPhonepe, findsOneWidget);
      expect(find.byType(UtrForm), findsNothing);
    });
  });

  // ---------------------------------------------------------------- Play Store build

  group('Play Store build pays with PhonePe (SPEC §9.27 C, owner\'s decision)', () {
    testWidgets('4th community: fee warning and the PhonePe step — never UPI', (tester) async {
      _phone(tester);
      final w = _World(play: true);
      await w.masters.load();
      w.account.nextRequest = _req(_request());
      await tester.pumpWidget(w.app(const SettingsScreen()));
      await tester.pumpAndSettle();

      expect(find.text(S.freeCommunitiesNote(3, 1000)), findsOneWidget);
      expect(find.text(S.playFreeCommunitiesNote(3)), findsNothing);
      await _tap(tester, find.widgetWithText(OutlinedButton, S.requestCommunity));
      await _tap(tester, find.widgetWithText(ListTile, 'Brahmin'));
      expect(_inDialog(find.text(S.playNoExtraCommunityPayment)), findsNothing);
      expect(_inDialog(find.text(S.extraCommunityFeeBodyPhonepe(3))), findsOneWidget);
      await _tap(tester, _inDialog(_button(S.continueToPay)));
      expect(w.account.requested, [4]);

      expect(find.byType(CommunityPaymentScreen), findsOneWidget);
      expect(find.text('Pay ₹1000 with PhonePe'), findsOneWidget);
      expect(find.text(S.onlinePaymentUnavailable), findsNothing);
      expect(find.byType(UpiPayCard), findsNothing);
      expect(find.byType(QrImageView), findsNothing);
      expect(find.byType(UtrForm), findsNothing);

      w.account.checkoutAnswers = [_req(_request(payment: _phonepePayment('created')))];
      w.account.confirmAnswers = [_check('paid')];
      await _tap(tester, _payWithPhonepe);
      expect(w.checkout.opened, [Uri.parse(_checkoutUrl)]);
      await _leaveAndReturn(tester);
      await tester.pumpAndSettle();
      expect(find.text(S.paymentReceived), findsOneWidget);
    });

    testWidgets('pending PhonePe rows can be paid; a UPI server still blocks', (tester) async {
      _phone(tester);
      final w = _World(play: true, account: _mine([_request()]));
      await tester.pumpWidget(w.app(const SettingsScreen()));
      await tester.pumpAndSettle();
      expect(find.text('Fee ₹1000 · ${S.notPaidYetPhonepe}'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, S.payAmount(1000)), findsOneWidget);

      // The server switched back to UPI: the Play build shows no way to pay.
      final upi = _World(
        play: true,
        account: _mine([
          _request(
            feeProvider: 'upi',
            payment: {'id': 5, 'status': 'created', 'provider': 'upi', 'upi': null},
          ),
        ], feeProvider: 'upi'),
      );
      await tester.pumpWidget(upi.app(const SettingsScreen(key: ValueKey('upi'))));
      await tester.pumpAndSettle();
      expect(find.text('Fee ₹1000 · ${S.onlinePaymentUnavailable}'), findsOneWidget);
      expect(find.text(S.playFreeCommunitiesNote(3)), findsOneWidget);
      expect(find.widgetWithText(FilledButton, S.payAmount(1000)), findsNothing);
    });
  });

  // ---------------------------------------------------------------- admin

  group('admin: PhonePe rows in Payments (SPEC §9.27 D)', () {
    final upiSubmitted = <String, dynamic>{
      'id': 22,
      'purpose': 'extra_community',
      'status': 'submitted',
      'provider': 'upi',
      'test': false,
      'amount_inr': 1000,
      'utr': '210987654321',
      'reference': 'WB22',
      'submitted_at': '2026-12-17T10:00:00.000Z',
      'agent': {'id': 8, 'full_name': 'Suresh Kumar', 'phone': '9000000008', 'agent_code': 'AP3C'},
      'community': {'id': 4, 'name': 'Brahmin'},
    };
    final phonepePaid = <String, dynamic>{
      'id': 3,
      'purpose': 'extra_community',
      'status': 'paid',
      'provider': 'phonepe',
      'test': true,
      'amount_inr': 1000,
      'utr': null,
      'order_id': 'WB-C1-mxslhx8p-2d7541',
      'transaction_id': 'OM2612181146285534509543',
      'paid_at': '2026-12-18T06:17:45.980Z',
      'note': null,
      'reference': 'WB3',
      'agent': {'id': 9, 'full_name': 'Ramesh', 'phone': '9000000009', 'agent_code': 'KA1B'},
      'community': {'id': 5, 'name': 'Vysya'},
    };

    testWidgets('PhonePe + TEST chips, order and transaction ids, no approve / reject', (
      tester,
    ) async {
      _phone(tester, const Size(400, 1400));
      final w = _World(admin: true);
      w.admin.byStatus = {
        PaymentStatus.submitted: [AdminPayment.fromJson(upiSubmitted)],
        'all': [AdminPayment.fromJson(upiSubmitted), AdminPayment.fromJson(phonepePaid)],
        PaymentStatus.refundDue: [
          AdminPayment.fromJson({
            ...phonepePaid,
            'id': 4,
            'status': 'refund_due',
            'test': false,
            'note': 'Community request rejected — refund it',
          }),
        ],
        PaymentStatus.failed: [
          AdminPayment.fromJson({
            ...phonepePaid,
            'id': 5,
            'status': 'failed',
            'transaction_id': null,
            'paid_at': null,
          }),
        ],
      };
      await tester.pumpWidget(w.app(const AdminPaymentsScreen()));
      await tester.pumpAndSettle();

      // To verify: the UPI row keeps its buttons and no PhonePe chips.
      expect(find.byKey(const ValueKey('chip-phonepe')), findsNothing);
      expect(_button(S.approve), findsOneWidget);
      expect(find.widgetWithText(OutlinedButton, S.reject), findsOneWidget);

      // All: the PhonePe row next to it.
      await _tap(tester, find.widgetWithText(ChoiceChip, S.filterAll));
      expect(w.admin.statuses.last, 'all');
      expect(find.byKey(const ValueKey('chip-phonepe')), findsOneWidget);
      expect(find.text(S.providerPhonepe), findsOneWidget);
      expect(find.byKey(const ValueKey('chip-test')), findsOneWidget);
      expect(find.text(S.testChip), findsOneWidget);
      expect(find.text(S.phonepeTestPaymentNote), findsOneWidget);
      expect(find.text('WB-C1-mxslhx8p-2d7541'), findsOneWidget);
      expect(find.text('OM2612181146285534509543'), findsOneWidget);
      expect(find.textContaining(RegExp('^${S.paidOn} \\d')), findsOneWidget);
      expect(find.text('${S.forCommunity}: Vysya'), findsOneWidget);
      expect(find.text('210987654321'), findsOneWidget, reason: 'the UPI row keeps its UTR');
      expect(_button(S.approve), findsOneWidget, reason: 'only the UPI row');
      expect(find.widgetWithText(OutlinedButton, S.reject), findsOneWidget);

      // Refund due: its own filter, the server's note, no buttons.
      await _tap(tester, find.widgetWithText(ChoiceChip, S.filterRefundDue));
      expect(w.admin.statuses.last, 'refund_due');
      expect(find.text('${S.noteLabel}: Community request rejected — refund it'), findsOneWidget);
      expect(find.text(S.statusRefundDue), findsOneWidget);
      expect(find.byKey(const ValueKey('chip-test')), findsNothing, reason: 'live keys');
      expect(_button(S.approve), findsNothing);

      // A PhonePe payment that did not go through is "failed", not "rejected".
      await _tap(tester, find.widgetWithText(ChoiceChip, S.filterRejected));
      expect(find.text(S.statusFailed), findsOneWidget);
      expect(find.text(S.statusRejected), findsNothing);
      expect(_button(S.approve), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });
}
