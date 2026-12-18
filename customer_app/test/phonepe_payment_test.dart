import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gandharva/models/customer.dart';
import 'package:gandharva/models/master_data.dart';
import 'package:gandharva/models/payment.dart';
import 'package:gandharva/models/profile.dart';
import 'package:gandharva/services/api_client.dart';
import 'package:gandharva/services/checkout_launcher.dart';
import 'package:gandharva/services/customer_auth_service.dart';
import 'package:gandharva/services/payment_service.dart';
import 'package:gandharva/services/profile_service.dart';
import 'package:gandharva/services/razorpay_gateway.dart';
import 'package:gandharva/services/upi_launcher.dart';
import 'package:gandharva/state/auth_state.dart';
import 'package:gandharva/state/masters_state.dart';
import 'package:gandharva/ui/screens/get_started/get_started_screen.dart';
import 'package:gandharva/ui/screens/my_profile/my_profile_screen.dart';
import 'package:gandharva/ui/screens/payment/checkout_screen.dart';
import 'package:gandharva/ui/screens/payment/phonepe_checkout.dart';
import 'package:gandharva/ui/screens/payment/upi_checkout.dart';
import 'package:gandharva/ui/strings.dart';
import 'package:gandharva/ui/theme.dart';
import 'package:provider/provider.dart';

import 'upi_payment_test.dart' show rowPaymentJson, upiMeJson;
import 'wedbook_test.dart' show mastersJson, ownProfileJson;

// SPEC §9.27 (v2.17 server, app 3.8.0): the registration fee through the
// PhonePe payment gateway — in the WhatsApp APK and in the Play build.

const _url = 'https://mercury-uat.phonepe.com/transact/uat_v3?token=tok1&routingKey=W';
const _url2 = 'https://mercury-uat.phonepe.com/transact/uat_v3?token=tok2&routingKey=W';
const _orderPath = '/customer/my-profiles/80/payment';
const _confirmPath = '/customer/payments/2/confirm';

/// A PhonePe payment as `POST /customer/my-profiles/:id/payment` and
/// `/confirm` return it (captured from the sandbox; `checkout_url` only while
/// it is `created`).
Map<String, dynamic> phonepePaymentJson(String status, {int id = 2, String url = _url, bool test = true}) => {
      'id': id,
      'purpose': 'profile_registration',
      'profile_id': 80,
      'status': status,
      'amount_paise': 15000,
      'amount_inr': 150,
      'currency': 'INR',
      'provider': 'phonepe',
      'order_id': 'WB-P80-mxslhwut-813255',
      'key_id': null,
      'utr': null,
      'submitted_at': null,
      'verified_at': null,
      'reject_reason': status == 'failed' ? 'PAYMENT_ERROR' : null,
      'upi': null,
      'phonepe': {
        'checkout_url': status == 'created' ? url : null,
        'expires_at': '2026-12-18T06:36:28.112Z',
        'environment': test ? 'SANDBOX' : 'PRODUCTION',
        'test': test,
      },
      'created_at': '2026-12-18T06:16:28.112Z',
      'paid_at': status == 'paid' ? '2026-12-18T06:18:00.000Z' : null,
    };

/// `/customer/auth/me` on a `phonepe` server: profile 80 unpaid.
Map<String, dynamic> phonepeMeJson({Map<String, dynamic>? payment}) => upiMeJson(provider: 'phonepe', payment: payment);

/// The same account once profile 80 is paid.
Map<String, dynamic> _paidMeJson() {
  final me = phonepeMeJson();
  final row = Map<String, dynamic>.from((me['profiles'] as List).single as Map);
  return {
    ...me,
    'profiles': [
      {...row, 'paid': true, 'paid_at': '2026-12-18T06:18:00.000Z', 'visibility': 'awaiting_approval'},
    ],
    'unlock': {'agent_linked': true, 'profile_registered': true, 'paid': true, 'approved': false},
  };
}

/// What `/confirm` answers for payment [id].
Map<String, dynamic> _confirmed(String status, {int id = 2}) => {
      'payment': phonepePaymentJson(status, id: id),
      'profile': {
        'id': 80,
        'full_name': 'Sita',
        'gender': 'bride',
        'status': 'hidden',
        'paid': status == 'paid',
        'paid_at': status == 'paid' ? '2026-12-18T06:18:00.000Z' : null,
        'visibility': status == 'paid' ? 'awaiting_approval' : 'payment_pending',
      },
      'customer': status == 'paid' ? _paidMeJson() : phonepeMeJson(),
    };

/// Answers POSTs from per-path queues (the last answer sticks; [replace]
/// swaps the queue); records every call. An answer is a map or an
/// [ApiException] to throw.
class _FakeApi extends ApiClient {
  final List<(String, Object?)> posts = [];
  final Map<String, List<Object>> _answers = {};

  void answer(String path, Object reply) => _answers.putIfAbsent(path, () => []).add(reply);

  void replace(String path, Object reply) => _answers[path] = [reply];

  List<Object?> bodiesFor(String path) => [
        for (final (p, b) in posts)
          if (p == path) b,
      ];

  @override
  Future<Map<String, dynamic>> post(String path, {Object? body}) async {
    posts.add((path, body));
    final queue = _answers[path];
    if (queue == null || queue.isEmpty) throw StateError('unexpected POST $path');
    final reply = queue.length == 1 ? queue.first : queue.removeAt(0);
    if (reply is ApiException) throw reply;
    return reply as Map<String, dynamic>;
  }

  @override
  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async =>
      throw ApiException('network_error', 'offline');

  @override
  Future<String?> readToken() async => 'jwt';

  @override
  String? get tokenSync => 'jwt';
}

/// The in-app browser tab: opens (or not); remembers the pages.
class _FakeCheckoutLauncher implements CheckoutLauncher {
  _FakeCheckoutLauncher({this.opens = true});

  bool opens;
  final opened = <String>[];

  @override
  Future<bool> open(String url) async {
    opened.add(url);
    return opens;
  }
}

/// Neither a UPI app nor Razorpay may open on a PhonePe server.
class _NoUpi implements UpiLauncher {
  int opened = 0;

  @override
  Future<bool> open(String uri) async {
    opened++;
    return false;
  }
}

class _NoRazorpay implements RazorpayGateway {
  int opened = 0;

  @override
  Future<RazorpayOutcome> open(Map<String, dynamic> options) async {
    opened++;
    return const RazorpayCancelled();
  }
}

/// AuthState with a fixed customer and no network.
class _FixedAuth extends AuthState {
  _FixedAuth(this._c, ApiClient api) : super(api: api, auth: CustomerAuthService(api));

  Customer _c;
  int refreshes = 0;

  @override
  Customer? get customer => _c;

  @override
  AgentCard? get agent => _c.agent;

  @override
  Future<bool> refresh() async {
    refreshes++;
    return true;
  }

  @override
  Future<void> refreshCustomer() async {}

  @override
  void setCustomer(Customer customer) {
    _c = customer;
    notifyListeners();
  }
}

class _FakeProfiles extends ProfileService {
  _FakeProfiles(super.api, this.own);

  final Map<String, dynamic> own;

  @override
  Future<MasterData> masters() async => MasterData.fromJson(mastersJson());

  @override
  Future<Profile> myProfile(int id) async => Profile.fromJson(own);
}

class _Host {
  _Host(Map<String, dynamic> me, {this.playStore = false, bool opens = true, Map<String, dynamic>? own}) {
    auth = _FixedAuth(Customer.fromJson(me), api);
    launcher = _FakeCheckoutLauncher(opens: opens);
    profiles = _FakeProfiles(api, own ?? ownProfileJson());
  }

  final bool playStore;
  final api = _FakeApi();
  final upi = _NoUpi();
  final razorpay = _NoRazorpay();
  late final _FixedAuth auth;
  late final _FakeCheckoutLauncher launcher;
  late final _FakeProfiles profiles;

  /// What the checkout returned when it closed.
  final popped = <bool>[];

  Widget wrap(Widget home) => MultiProvider(
        providers: [
          Provider<ApiClient>.value(value: api),
          Provider<PaymentService>.value(value: PaymentService(api, playStore: playStore)),
          Provider<ProfileService>.value(value: profiles),
          Provider<RazorpayGateway>.value(value: razorpay),
          Provider<UpiLauncher>.value(value: upi),
          Provider<CheckoutLauncher>.value(value: launcher),
          ChangeNotifierProvider<MastersState>(create: (_) => MastersState(profiles)),
          ChangeNotifierProvider<AuthState>.value(value: auth),
        ],
        child: MaterialApp(theme: AppTheme.light(), home: home),
      );

  Future<void> openCheckout(WidgetTester tester) async {
    await tester.pumpWidget(wrap(Builder(
      builder: (context) => Scaffold(
        body: Center(
          child: TextButton(
            onPressed: () async => popped.add(await CheckoutScreen.open(context, profileId: 80, profileName: 'Sita')),
            child: const Text('open checkout'),
          ),
        ),
      ),
    )));
    await tester.tap(find.text('open checkout'));
    await _settle(tester);
  }

  List<Object?> get confirms => api.bodiesFor(_confirmPath);
  List<Object?> get orders => api.bodiesFor(_orderPath);
}

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

/// Lets futures, route transitions and snack bars run (1 s of fake time).
Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _tapVisible(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
}

/// The app goes to the background (PhonePe's page on top) and comes back.
Future<void> _leaveAndComeBack(WidgetTester tester) async {
  for (final s in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused]) {
    tester.binding.handleAppLifecycleStateChanged(s);
  }
  await tester.pump();
  for (final s in [AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
    tester.binding.handleAppLifecycleStateChanged(s);
  }
  await tester.pump();
}

void main() {
  // ================================================================ models

  group('Payment / PhonePe JSON (SPEC §9.27 B)', () {
    test('a PhonePe order carries the checkout page, its expiry and test mode', () {
      final p = Payment.fromJson(phonepePaymentJson('created'));
      expect(p.provider, 'phonepe');
      expect(p.isPhonepe, isTrue);
      expect(p.isUpi, isFalse);
      expect(p.upi, isNull);
      expect(p.amountInr, 150);
      expect(p.orderId, 'WB-P80-mxslhwut-813255');
      final pp = p.phonepe!;
      expect(pp.checkoutUrl, _url);
      expect(pp.canOpen, isTrue);
      expect(pp.expiresAt, DateTime.parse('2026-12-18T06:36:28.112Z').toLocal());
      expect(pp.environment, 'SANDBOX');
      expect(pp.test, isTrue);
    });

    test('expired / settled orders have no page; production is not test mode', () {
      final paid = Payment.fromJson(phonepePaymentJson('paid', test: false));
      expect(paid.isPaid, isTrue);
      expect(paid.phonepe!.checkoutUrl, isNull);
      expect(paid.phonepe!.canOpen, isFalse);
      expect(paid.phonepe!.environment, 'PRODUCTION');
      expect(paid.phonepe!.test, isFalse);
      expect(Payment.fromJson(phonepePaymentJson('failed')).phonepe!.canOpen, isFalse);
    });

    test('other providers / odd values: no PhonePe block', () {
      expect(Payment.fromJson({'id': 1, 'status': 'created', 'amount_inr': 150, 'provider': 'upi'}).phonepe, isNull);
      expect(PhonepeDetails.tryParse(null), isNull);
      expect(PhonepeDetails.tryParse('https://phonepe.com'), isNull);
      final bare = PhonepeDetails.tryParse({'checkout_url': '  ', 'test': 'yes'})!;
      expect(bare.checkoutUrl, isNull);
      expect(bare.test, isFalse, reason: 'only a real true is test mode');
    });

    test('the account says phonepe', () {
      expect(Customer.fromJson(phonepeMeJson()).paymentProvider, 'phonepe');
    });

    test('a profile paid through PhonePe reads "paid online"', () {
      expect(S.paidViaLine('phonepe'), 'Fee: paid online');
    });

    test('shownUpiState: an old UPI payment being verified always shows; "not verified" only on UPI', () {
      final submitted = ProfilePayment.tryParse(rowPaymentJson('submitted'));
      final rejected = ProfilePayment.tryParse(rowPaymentJson('failed', reason: 'No such UTR'));
      final open = ProfilePayment.tryParse(rowPaymentJson('created', utr: null));
      expect(shownUpiState(submitted, 'phonepe'), same(submitted));
      expect(shownUpiState(submitted, 'upi'), same(submitted));
      expect(shownUpiState(rejected, 'upi'), same(rejected));
      expect(shownUpiState(rejected, 'phonepe'), isNull);
      expect(shownUpiState(open, 'upi'), isNull);
      expect(shownUpiState(null, 'upi'), isNull);

      final unpaid = Profile.fromJson({
        ...ownProfileJson(),
        'id': 80,
        'paid': false,
        'paid_at': null,
        'payment': rowPaymentJson('failed', reason: 'x'),
      });
      expect(upiStateOf(unpaid, Customer.fromJson(phonepeMeJson())), isNull);
      expect(upiStateOf(unpaid, Customer.fromJson(upiMeJson()))!.isRejected, isTrue);
    });
  });

  // ================================================================ service

  group('PaymentService (PhonePe)', () {
    test('PhonePe is paid in the app — in the Play build too (owner\'s decision)', () {
      expect(PaymentService.supportsInApp('phonepe', playStore: false), isTrue);
      expect(PaymentService.supportsInApp('phonepe', playStore: true), isTrue);
      final play = PaymentService(_FakeApi(), playStore: true);
      expect(play.canPayInApp('phonepe'), isTrue);
      expect(play.offersPayment('phonepe'), isTrue);
      // UPI and Razorpay stay out of the Play build.
      expect(play.offersPayment('upi'), isFalse);
      expect(play.offersPayment('razorpay'), isFalse);
    });

    test('openPhonepe: the payable order; another provider → changed; no page → not available', () async {
      final api = _FakeApi()..answer(_orderPath, {'payment': phonepePaymentJson('created')});
      final order = await PaymentService(api).openPhonepe(80);
      expect(order.id, 2);
      expect(order.phonepe!.checkoutUrl, _url);
      expect(api.bodiesFor(_orderPath), [null], reason: 'POST without a body');

      final upi = _FakeApi()
        ..answer(_orderPath, {
          'payment': {'id': 9, 'status': 'created', 'amount_inr': 150, 'provider': 'upi'},
        });
      await expectLater(
        PaymentService(upi).openPhonepe(80),
        throwsA(isA<ApiException>().having((e) => e.code, 'code', 'payment_provider_changed')),
      );

      final noPage = _FakeApi()..answer(_orderPath, {'payment': phonepePaymentJson('created')..['phonepe'] = null});
      await expectLater(
        PaymentService(noPage).openPhonepe(80),
        throwsA(isA<ApiException>()
            .having((e) => e.code, 'code', 'payment_provider_error')
            .having((e) => e.status, 'status', 503)),
      );
    });

    test('openPhonepe passes the server\'s 409s on', () async {
      for (final code in ['already_paid', 'payment_under_review']) {
        final api = _FakeApi()..answer(_orderPath, ApiException(code, 'x', status: 409));
        await expectLater(
          PaymentService(api).openPhonepe(80),
          throwsA(isA<ApiException>().having((e) => e.code, 'code', code)),
        );
      }
    });

    test('confirmPhonepe posts {} to /confirm and reads paid / failed / created', () async {
      final api = _FakeApi()
        ..answer(_confirmPath, _confirmed('created'))
        ..answer(_confirmPath, _confirmed('failed'))
        ..answer(_confirmPath, _confirmed('paid'));
      final service = PaymentService(api);
      final order = Payment.fromJson(phonepePaymentJson('created'));
      expect((await service.confirmPhonepe(order)).payment.status, 'created');
      expect((await service.confirmPhonepe(order)).payment.isFailed, isTrue);
      final paid = await service.confirmPhonepe(order);
      expect(paid.payment.isPaid, isTrue);
      expect(paid.profile!.visibility, ProfileVisibility.awaitingApproval);
      expect(paid.customer!.unlock.paid, isTrue);
      expect(api.bodiesFor(_confirmPath), [{}, {}, {}]);
    });
  });

  // ================================================================ checkout

  group('Checkout with PhonePe (SPEC §9.27 B)', () {
    testWidgets('pay → PhonePe\'s page opens → back in the app → checking → paid', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson());
      host.api
        ..answer(_orderPath, {'payment': phonepePaymentJson('created')})
        ..answer(_confirmPath, _confirmed('created'))
        ..answer(_confirmPath, _confirmed('paid'));
      await host.openCheckout(tester);

      // The order is fetched on open (the server reuses it), so test mode shows up front.
      expect(host.orders, hasLength(1));
      expect(find.byType(PhonepeCheckout), findsOneWidget);
      expect(find.text(S.phonepeSecure), findsOneWidget);
      expect(find.text(S.phonepeTestMode), findsOneWidget);
      expect(find.text(S.payWithPhonepe(150)), findsOneWidget);
      // No UPI / UTR / Razorpay / "not available" wording.
      expect(find.byType(UpiCheckout), findsNothing);
      expect(find.textContaining('UTR'), findsNothing);
      expect(find.text(S.upiStep1), findsNothing);
      expect(find.text(S.razorpaySecure), findsNothing);
      expect(find.text(S.paymentUnavailable), findsNothing);
      expect(find.text(S.paymentComingSoon), findsNothing);
      expect(find.text(S.simulateFailure), findsNothing);

      // Coming back to the app before paying checks nothing.
      await _leaveAndComeBack(tester);
      expect(host.confirms, isEmpty);

      await tester.tap(find.text(S.payWithPhonepe(150)));
      await _settle(tester);
      expect(host.orders, hasLength(2), reason: 'asked again: a fresh order if the old one expired');
      expect(host.launcher.opened, [_url]);
      expect(host.confirms, isEmpty, reason: 'nothing is checked while the page is open');
      expect(find.text(S.phonepeWaitingTitle), findsOneWidget);
      expect(find.text(S.checkPayment), findsOneWidget);
      expect(find.text(S.payWithPhonepeAgain), findsOneWidget);

      // They pay, close the tab and are back: "Checking…", then the server asks PhonePe.
      await _leaveAndComeBack(tester);
      expect(find.text(S.phonepeChecking), findsOneWidget);
      expect(host.confirms, [{}]);
      // Not confirmed yet → asked again 3 s later → paid.
      await tester.pump(const Duration(seconds: 3));
      await _settle(tester);
      expect(host.confirms, [{}, {}]);
      expect(find.text(S.paymentSuccessTitle), findsOneWidget);
      expect(find.text(S.chipWaitingForAgent), findsOneWidget);
      expect(host.auth.customer!.unlock.paid, isTrue, reason: 'the account follows at once');
      expect(host.upi.opened, 0);
      expect(host.razorpay.opened, 0);

      await tester.tap(find.text(S.done));
      await _settle(tester);
      expect(host.popped, [true]);
      expect(tester.takeException(), isNull);
    });

    testWidgets('not confirmed after ~30 s → Check again → failed → Try again opens a new order', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson());
      host.api
        ..answer(_orderPath, {'payment': phonepePaymentJson('created')})
        ..answer(_confirmPath, _confirmed('created'));
      await host.openCheckout(tester);
      await tester.tap(find.text(S.payWithPhonepe(150)));
      await _settle(tester);
      await _leaveAndComeBack(tester);
      expect(find.text(S.phonepeChecking), findsOneWidget);

      // Every 3 s, ten checks in all.
      for (var i = 0; i < 9; i++) {
        await tester.pump(const Duration(seconds: 3));
      }
      await _settle(tester);
      expect(host.confirms, hasLength(10));
      expect(find.text(S.phonepeChecking), findsNothing);
      expect(find.text(S.phonepeNotConfirmedTitle), findsOneWidget);
      expect(find.text(S.phonepeNotConfirmedBody), findsOneWidget);
      expect(find.text(S.checkAgain), findsOneWidget);
      expect(find.text(S.payWithPhonepeAgain), findsOneWidget);
      // No more checks on their own.
      await tester.pump(const Duration(seconds: 10));
      expect(host.confirms, hasLength(10));

      // Check again: one check — PhonePe says it failed.
      host.api.replace(_confirmPath, _confirmed('failed'));
      await _tapVisible(tester, find.text(S.checkAgain));
      await _settle(tester);
      expect(host.confirms, hasLength(11));
      expect(find.text(S.phonepeFailedTitle), findsOneWidget);
      expect(find.text(S.phonepeFailedBody), findsOneWidget);
      expect(find.text(S.tryAgain), findsOneWidget);

      // Coming back now checks nothing: that order is settled.
      await _leaveAndComeBack(tester);
      await _settle(tester);
      expect(host.confirms, hasLength(11));

      // Try again: the server gives a NEW order (the failed one is not reused).
      host.api.replace(_orderPath, {'payment': phonepePaymentJson('created', id: 3, url: _url2)});
      await _tapVisible(tester, find.text(S.tryAgain));
      await _settle(tester);
      expect(host.launcher.opened, [_url, _url2]);
      expect(find.text(S.phonepeWaitingTitle), findsOneWidget);

      // … and that one is checked when they come back.
      host.api.answer('/customer/payments/3/confirm', _confirmed('paid', id: 3));
      await _leaveAndComeBack(tester);
      await _settle(tester);
      expect(host.api.bodiesFor('/customer/payments/3/confirm'), [{}]);
      expect(find.text(S.paymentSuccessTitle), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('Check payment while waiting; Pay with PhonePe again reopens the order', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson());
      host.api
        ..answer(_orderPath, {'payment': phonepePaymentJson('created')})
        ..answer(_confirmPath, _confirmed('created'));
      await host.openCheckout(tester);
      await tester.tap(find.text(S.payWithPhonepe(150)));
      await _settle(tester);

      // Without leaving the app (e.g. a split screen): Check payment by hand.
      await _tapVisible(tester, find.text(S.checkPayment));
      await tester.pump();
      expect(find.text(S.phonepeChecking), findsOneWidget);
      expect(host.confirms, hasLength(1));

      // Pay with PhonePe again in the middle: the checks stop, the page reopens.
      await _tapVisible(tester, find.text(S.payWithPhonepeAgain));
      await _settle(tester);
      expect(host.launcher.opened, [_url, _url]);
      expect(find.text(S.phonepeWaitingTitle), findsOneWidget);
      await tester.pump(const Duration(seconds: 30));
      expect(host.confirms, hasLength(1), reason: 'the dropped poll asks nothing more');
      expect(tester.takeException(), isNull);
    });

    testWidgets('no browser could open the page → a message, nothing to check', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson(), opens: false);
      host.api.answer(_orderPath, {'payment': phonepePaymentJson('created')});
      await host.openCheckout(tester);
      await tester.tap(find.text(S.payWithPhonepe(150)));
      await _settle(tester);
      expect(host.launcher.opened, [_url]);
      expect(find.text(S.phonepeNoBrowser), findsOneWidget);
      expect(find.text(S.phonepeWaitingTitle), findsNothing);
      await _leaveAndComeBack(tester);
      expect(host.confirms, isEmpty);
      expect(find.text(S.payWithPhonepe(150)), findsOneWidget);
    });

    testWidgets('production keys: no test-mode notice', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson());
      host.api.answer(_orderPath, {'payment': phonepePaymentJson('created', test: false)});
      await host.openCheckout(tester);
      expect(find.text(S.phonepeSecure), findsOneWidget);
      expect(find.text(S.phonepeTestMode), findsNothing);
    });

    testWidgets('an older UPI payment being verified → its message', (tester) async {
      await _phone(tester);
      final review = _Host(phonepeMeJson());
      review.api.answer(_orderPath, ApiException('payment_under_review', 'x', status: 409));
      await review.openCheckout(tester);
      expect(find.text(S.errPaymentUnderReview), findsOneWidget);
      expect(find.text(S.phonepeTestMode), findsNothing);
    });

    testWidgets('already paid (an earlier order went through) → closes as paid', (tester) async {
      await _phone(tester);
      final paid = _Host(phonepeMeJson());
      paid.api.answer(_orderPath, ApiException('already_paid', 'x', status: 409));
      await paid.openCheckout(tester);
      expect(paid.popped, [true]);
      expect(paid.auth.refreshes, greaterThan(0));
    });

    testWidgets('PhonePe can\'t be reached while checking → not confirmed yet + the reason', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson());
      host.api
        ..answer(_orderPath, {'payment': phonepePaymentJson('created')})
        ..answer(_confirmPath,
            ApiException('payment_provider_error', 'Could not check the payment — try again in a minute', status: 503));
      await host.openCheckout(tester);
      await tester.tap(find.text(S.payWithPhonepe(150)));
      await _settle(tester);
      await _leaveAndComeBack(tester);
      await _settle(tester);
      expect(find.text(S.phonepeNotConfirmedTitle), findsOneWidget);
      expect(find.text('Could not check the payment — try again in a minute'), findsOneWidget);
      expect(find.text(S.checkAgain), findsOneWidget);
    });
  });

  // ================================================================ Play build

  group('PhonePe in the Play build (SPEC §9.27 G)', () {
    testWidgets('checkout offers PhonePe, not "isn\'t available"', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson(), playStore: true);
      host.api.answer(_orderPath, {'payment': phonepePaymentJson('created')});
      await host.openCheckout(tester);
      expect(find.text(S.paymentUnavailable), findsNothing);
      expect(find.text(S.payWithPhonepe(150)), findsOneWidget);
      await tester.tap(find.text(S.payWithPhonepe(150)));
      await _settle(tester);
      expect(host.launcher.opened, [_url]);
    });

    testWidgets('Get started: "Pay ₹150 or use a gift code" with the Pay button', (tester) async {
      await _phone(tester);
      final host = _Host(phonepeMeJson(), playStore: true);
      await tester.pumpWidget(host.wrap(const GetStartedScreen()));
      await tester.pump();
      await tester.scrollUntilVisible(find.text(S.payFee(150)), 300, scrollable: find.byType(Scrollable).first);
      expect(find.text(S.step3Title(150)), findsOneWidget);
      expect(find.text(S.step3TitleNoPayment), findsNothing);
      expect(find.text(S.paymentUnavailable), findsNothing);
      expect(find.text(S.payFee(150)), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    });

    testWidgets('My profile: "Pay ₹150", no "Fee not paid" / "isn\'t available"', (tester) async {
      await _phone(tester);
      final own = {
        ...ownProfileJson(),
        'id': 80,
        'full_name': 'Sita',
        'paid': false,
        'paid_at': null,
        'visibility': 'payment_pending',
        'payment': null,
      };
      final host = _Host(phonepeMeJson(), playStore: true, own: own);
      await tester.pumpWidget(host.wrap(const MyProfileScreen(profileId: 80)));
      await tester.pump();
      await tester.pump();
      expect(find.text(S.paymentUnavailable), findsNothing);
      await tester.scrollUntilVisible(find.text(S.chipPay(150)), 300, scrollable: find.byType(Scrollable).first);
      expect(find.text(S.chipPay(150)), findsOneWidget);
      expect(find.text(S.chipFeeNotPaid), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });

  // ================================================================ UPI leftovers

  group('An older UPI payment on a PhonePe server', () {
    testWidgets('"not verified" is not shown — they simply pay with PhonePe', (tester) async {
      await _phone(tester);
      final rejected = rowPaymentJson('failed', reason: 'No such UTR');
      final host = _Host(phonepeMeJson(payment: rejected));
      await tester.pumpWidget(host.wrap(const GetStartedScreen()));
      await tester.pump();
      await tester.scrollUntilVisible(find.text(S.payFee(150)), 300, scrollable: find.byType(Scrollable).first);
      expect(find.textContaining('Payment not verified'), findsNothing);
      expect(find.text(S.fixPayment), findsNothing);
      expect(find.text(S.payFee(150)), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    });

    testWidgets('one still being verified keeps its card', (tester) async {
      await _phone(tester);
      final submitted = rowPaymentJson('submitted');
      final own = {
        ...ownProfileJson(),
        'id': 80,
        'full_name': 'Sita',
        'paid': false,
        'paid_at': null,
        'visibility': 'payment_pending',
        'payment': submitted,
      };
      final host = _Host(phonepeMeJson(payment: submitted), own: own);
      await tester.pumpWidget(host.wrap(const MyProfileScreen(profileId: 80)));
      await tester.pump();
      await tester.pump();
      expect(find.byType(UpiUnderReviewCard), findsOneWidget);
      expect(find.text(S.viewPaymentStatus), findsOneWidget);
    });
  });
}
