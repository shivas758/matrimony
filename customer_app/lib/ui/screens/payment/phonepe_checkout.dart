import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../models/payment.dart';
import '../../../services/api_client.dart';
import '../../../services/checkout_launcher.dart';
import '../../../services/payment_service.dart';
import '../../strings.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// Where a PhonePe registration fee stands on the checkout page.
enum PhonepePhase {
  /// Nothing opened yet: *Pay ₹150 with PhonePe*.
  start,

  /// PhonePe's page was opened — waiting for the family to come back.
  waiting,

  /// Asking the server, which asks PhonePe.
  checking,

  /// PhonePe has not confirmed it (yet): *Check again* / *Pay with PhonePe*.
  notConfirmed,

  /// PhonePe says it did not go through: *Try again* (a new order).
  failed,
}

/// The PhonePe part of the checkout (SPEC §9.27 B), shown by the checkout
/// screen when the server's provider is `phonepe` — in the Play build too:
/// 1. On open, the profile's payable order is fetched (the server reuses an
///    open one), so "PhonePe test mode" shows before anyone pays.
/// 2. *Pay ₹150 with PhonePe* asks for the order again (a fresh one once it
///    expired or failed) and opens its checkout page in an in-app browser tab
///    ([CheckoutLauncher]). The family pays there (UPI app, card, net
///    banking); PhonePe then shows our "payment finished" page and they close
///    the tab.
/// 3. Back in the app (the app is `resumed` while a page is open) —
///    "Checking your payment with PhonePe…": the server asks PhonePe; still
///    `created` → asked again every [pollInterval], [pollAttempts] times in
///    all, then "Payment not confirmed yet" with *Check again* and *Pay with
///    PhonePe*. `paid` → [onPaid] (the checkout's success view); `failed` →
///    "Payment did not go through" + *Try again*.
///
/// `already_paid` / `payment_provider_changed` go to [onHandOff] (the
/// checkout screen closes as paid / follows the new provider).
class PhonepeCheckout extends StatefulWidget {
  const PhonepeCheckout({
    super.key,
    required this.profileId,
    required this.fee,
    required this.onPaid,
    required this.onHandOff,
    this.pollInterval = const Duration(seconds: 3),
    this.pollAttempts = 10,
  });

  final int profileId;

  /// The registration fee in rupees (the order's own amount wins).
  final num? fee;

  /// PhonePe confirmed the payment — the checkout shows its success view.
  final Future<void> Function(PaymentResult result) onPaid;

  /// `already_paid` and `payment_provider_changed`: the checkout screen's own
  /// handling.
  final Future<void> Function(ApiException e) onHandOff;

  /// How long to wait between two checks while PhonePe says "not yet".
  final Duration pollInterval;

  /// How many checks after coming back, before "not confirmed yet".
  final int pollAttempts;

  @override
  State<PhonepeCheckout> createState() => _PhonepeCheckoutState();
}

class _PhonepeCheckoutState extends State<PhonepeCheckout> with WidgetsBindingObserver {
  PhonepePhase _phase = PhonepePhase.start;

  /// The order last opened (or fetched on open).
  Payment? _order;

  /// Fetching the order on open.
  bool _preparing = true;

  /// Fetching the order for *Pay* and opening its page.
  bool _opening = false;

  /// PhonePe's page was opened and the payment is not settled yet: coming
  /// back to the app checks it.
  bool _awaitingReturn = false;
  String? _error;

  /// Bumped to drop a check in flight (a new *Pay*, or the page closing).
  int _run = 0;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _prepare();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _run++;
    _pollTimer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back from PhonePe's page (the family closed the tab, or a UPI app
    // returned): ask where the payment stands.
    if (state == AppLifecycleState.resumed && _awaitingReturn && _phase != PhonepePhase.checking) {
      _check(poll: true);
    }
  }

  /// The profile's payable order, so the page knows it is test mode before
  /// anyone pays. Errors other than the hand-offs only show a banner — *Pay*
  /// asks again.
  Future<void> _prepare() async {
    try {
      final order = await context.read<PaymentService>().openPhonepe(widget.profileId);
      if (!mounted) return;
      setState(() => _order = order);
    } on ApiException catch (e) {
      if (!mounted) return;
      if (_isHandOff(e)) {
        await widget.onHandOff(e);
        return;
      }
      setState(() => _error = friendlyMessage(e));
    } finally {
      if (mounted) setState(() => _preparing = false);
    }
  }

  static bool _isHandOff(ApiException e) => e.code == 'already_paid' || e.code == 'payment_provider_changed';

  /// *Pay*: the payable order (reused, or a new one), then its page.
  Future<void> _pay() async {
    if (_opening || _preparing) return;
    final service = context.read<PaymentService>();
    final launcher = context.read<CheckoutLauncher>();
    // A check in flight is dropped — they are paying (again).
    _run++;
    _pollTimer?.cancel();
    setState(() {
      _opening = true;
      _error = null;
      if (_phase == PhonepePhase.checking) _phase = PhonepePhase.notConfirmed;
    });
    try {
      final order = await service.openPhonepe(widget.profileId);
      if (!mounted) return;
      _order = order;
      // Set before opening: coming back may be reported before open() returns.
      _awaitingReturn = true;
      final opened = await launcher.open(order.phonepe!.checkoutUrl!);
      if (!mounted) return;
      if (!opened) {
        _awaitingReturn = false;
        setState(() => _error = S.phonepeNoBrowser);
        return;
      }
      if (_phase != PhonepePhase.checking) setState(() => _phase = PhonepePhase.waiting);
    } on ApiException catch (e) {
      if (!mounted) return;
      if (_isHandOff(e)) {
        _awaitingReturn = false;
        await widget.onHandOff(e);
        return;
      }
      setState(() => _error = friendlyMessage(e));
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  /// Asks the server (which asks PhonePe) where the order stands; with [poll]
  /// keeps asking every [PhonepeCheckout.pollInterval] while it is not
  /// finished, [PhonepeCheckout.pollAttempts] times in all.
  Future<void> _check({required bool poll}) async {
    final order = _order;
    if (order == null || _phase == PhonepePhase.checking) return;
    final run = ++_run;
    final service = context.read<PaymentService>();
    setState(() {
      _phase = PhonepePhase.checking;
      _error = null;
    });
    final attempts = poll && widget.pollAttempts > 1 ? widget.pollAttempts : 1;
    try {
      for (var i = 0; i < attempts; i++) {
        if (i > 0) {
          await _wait(widget.pollInterval);
          if (!mounted || run != _run) return;
        }
        final result = await service.confirmPhonepe(order);
        if (!mounted || run != _run) return;
        if (result.payment.isPaid) {
          _awaitingReturn = false;
          await widget.onPaid(result);
          return;
        }
        if (result.payment.isFailed) {
          _awaitingReturn = false;
          setState(() => _phase = PhonepePhase.failed);
          return;
        }
      }
      setState(() => _phase = PhonepePhase.notConfirmed);
    } on ApiException catch (e) {
      if (!mounted || run != _run) return;
      if (_isHandOff(e)) {
        _awaitingReturn = false;
        await widget.onHandOff(e);
        return;
      }
      setState(() {
        _phase = PhonepePhase.notConfirmed;
        _error = friendlyMessage(e);
      });
    }
  }

  /// A cancellable pause between two checks.
  Future<void> _wait(Duration d) {
    final done = Completer<void>();
    _pollTimer?.cancel();
    _pollTimer = Timer(d, done.complete);
    return done.future;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final amount = _order?.amountInr ?? widget.fee;
    final busy = _opening || _preparing;
    final checking = _phase == PhonepePhase.checking;
    final canCheck = _phase == PhonepePhase.waiting || _phase == PhonepePhase.notConfirmed;

    final payButton = canCheck || checking
        ? OutlinedButton.icon(
            onPressed: busy ? null : _pay,
            icon: _opening ? const ButtonSpinner(color: AppColors.wine) : const Icon(Icons.open_in_new_rounded),
            label: const Text(S.payWithPhonepeAgain),
          )
        : FilledButton.icon(
            onPressed: busy ? null : _pay,
            icon: busy ? const ButtonSpinner() : const Icon(Icons.lock_rounded),
            label: Text(_phase == PhonepePhase.failed ? S.tryAgain : S.payWithPhonepe(amount)),
          );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const NoticeCard(
          icon: Icons.verified_user_outlined,
          title: S.phonepeSecure,
          tint: AppColors.success,
        ),
        if (_order?.phonepe?.test == true) ...[
          const SizedBox(height: 12),
          const NoticeCard(
            icon: Icons.science_outlined,
            title: S.phonepeTestMode,
            tint: AppColors.warning,
          ),
        ],
        if (_phase == PhonepePhase.waiting) ...[
          const SizedBox(height: 16),
          const NoticeCard(
            icon: Icons.open_in_browser_rounded,
            title: S.phonepeWaitingTitle,
            body: S.phonepeWaitingBody,
            tint: AppColors.goldDark,
          ),
        ],
        if (checking) ...[
          const SizedBox(height: 16),
          const NoticeCard(
            icon: Icons.sync_rounded,
            title: S.phonepeChecking,
            tint: AppColors.goldDark,
            child: Padding(
              padding: EdgeInsets.only(top: 12),
              child: LinearProgressIndicator(),
            ),
          ),
        ],
        if (_phase == PhonepePhase.notConfirmed) ...[
          const SizedBox(height: 16),
          const NoticeCard(
            icon: Icons.hourglass_top_rounded,
            title: S.phonepeNotConfirmedTitle,
            body: S.phonepeNotConfirmedBody,
            tint: AppColors.warning,
          ),
        ],
        if (_phase == PhonepePhase.failed) ...[
          const SizedBox(height: 16),
          NoticeCard(
            icon: Icons.error_outline_rounded,
            title: S.phonepeFailedTitle,
            body: S.phonepeFailedBody,
            tint: theme.colorScheme.error,
          ),
        ],
        if (_error != null) ...[
          const SizedBox(height: 16),
          ErrorBanner(message: _error!),
        ],
        const SizedBox(height: 24),
        if (canCheck) ...[
          FilledButton.icon(
            onPressed: busy ? null : () => _check(poll: _phase == PhonepePhase.waiting),
            icon: const Icon(Icons.refresh_rounded),
            label: Text(_phase == PhonepePhase.waiting ? S.checkPayment : S.checkAgain),
          ),
          const SizedBox(height: 10),
        ],
        payButton,
      ],
    );
  }
}
