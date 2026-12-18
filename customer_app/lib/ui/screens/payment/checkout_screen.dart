import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../models/payment.dart';
import '../../../models/profile.dart';
import '../../../services/api_client.dart';
import '../../../services/payment_service.dart';
import '../../../services/razorpay_gateway.dart';
import '../../../state/auth_state.dart';
import '../../strings.dart';
import '../../theme.dart';
import '../../widgets/common.dart';
import 'phonepe_checkout.dart';
import 'upi_checkout.dart';

/// The registration-fee checkout for one profile (SPEC §9.12, §9.19 B, §9.20,
/// §9.27).
/// - `mock`: amount, what it is for, "Test mode — no money is charged",
///   *Pay* and *Simulate failure*.
/// - `razorpay`: amount, "Secure payment by Razorpay", *Pay* → Razorpay
///   Checkout → the server confirms it. Cancel / failure show a note and
///   *Try again* starts a new order.
/// - `upi`: amount, then [UpiCheckout] — pay with a UPI app / QR / UPI ID,
///   enter the UTR, an admin verifies it.
/// - `phonepe`: amount, then [PhonepeCheckout] — PhonePe's checkout page in
///   an in-app browser tab; back in the app the server checks with PhonePe.
/// - any other provider: "Online payment is coming soon", never an order.
/// - the Play build ([PaymentService.playStore]): mock and PhonePe only;
///   anything else reads "Online payment isn't available in this version yet"
///   (SPEC §9.20 G, §9.27 G).
/// Pops `true` once the profile is paid.
class CheckoutScreen extends StatefulWidget {
  const CheckoutScreen({super.key, required this.profileId, required this.profileName});

  final int profileId;
  final String profileName;

  /// Opens the checkout; resolves to true when the profile got paid.
  static Future<bool> open(BuildContext context, {required int profileId, required String profileName}) async {
    final paid = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => CheckoutScreen(profileId: profileId, profileName: profileName)),
    );
    return paid == true;
  }

  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

enum _CheckoutNote { none, cancelled, failed }

class _CheckoutScreenState extends State<CheckoutScreen> {
  bool _busy = false;
  PaymentResult? _result;
  String? _error;

  /// The amount from the last order, once one exists (else the account's fee).
  num? _amount;

  /// Razorpay: how the last Checkout ended when it did not pay.
  _CheckoutNote _note = _CheckoutNote.none;

  /// Razorpay: paid in Checkout, but the server could not be reached to
  /// confirm it — the next tap retries the confirm instead of a new order.
  (Payment, RazorpaySuccess)? _unconfirmed;

  Future<void> _pay({bool simulateFailure = false}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await context
          .read<PaymentService>()
          .payMock(widget.profileId, simulateFailure: simulateFailure);
      if (!mounted) return;
      await _apply(result);
    } on ApiException catch (e) {
      await _onError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Razorpay (SPEC §9.19 B): a fresh order → Checkout → confirm.
  Future<void> _payRazorpay() async {
    if (_busy) return;
    final service = context.read<PaymentService>();
    final gateway = context.read<RazorpayGateway>();
    final phone = context.read<AuthState>().customer?.phone;
    final color = PaymentService.hexColor(Theme.of(context).colorScheme.primary);
    setState(() {
      _busy = true;
      _error = null;
      _note = _CheckoutNote.none;
    });
    try {
      var pending = _unconfirmed;
      if (pending == null) {
        final attempt = await service.openRazorpay(widget.profileId, gateway, phone: phone, themeColor: color);
        if (!mounted) return;
        _amount = attempt.order.amountInr;
        switch (attempt.outcome) {
          case RazorpayCancelled():
            setState(() => _note = _CheckoutNote.cancelled);
            return;
          case RazorpayFailed(:final message):
            debugPrint('[checkout] Razorpay did not complete: $message');
            setState(() => _note = _CheckoutNote.failed);
            return;
          case final RazorpaySuccess success:
            pending = (attempt.order, success);
        }
      }
      _unconfirmed = pending;
      final result = await service.confirmRazorpay(pending.$1, pending.$2);
      _unconfirmed = null;
      if (!mounted) return;
      if (!result.payment.isPaid) {
        setState(() => _note = _CheckoutNote.failed);
        return;
      }
      await _apply(result);
    } on ApiException catch (e) {
      // Keep a paid-but-unconfirmed payment only for a network / server hiccup.
      if (!_isTransient(e)) _unconfirmed = null;
      await _onError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  static bool _isTransient(ApiException e) =>
      e.code == 'network_error' || e.code == 'server_error' || (e.status ?? 0) >= 500;

  Future<void> _apply(PaymentResult result) async {
    setState(() {
      _result = result;
      _amount = result.payment.amountInr;
    });
    final customer = result.customer;
    if (customer != null) {
      context.read<AuthState>().setCustomer(customer);
    } else {
      await context.read<AuthState>().refresh();
    }
  }

  Future<void> _onError(ApiException e) async {
    if (!mounted) return;
    if (e.code == 'already_paid') {
      // Paid meanwhile (another device, a retry, Razorpay's webhook) — treat it as done.
      await context.read<AuthState>().refresh();
      if (mounted) Navigator.of(context).pop(true);
      return;
    }
    if (e.code == 'payment_provider_changed') {
      // The server switched provider: re-read the account so this page follows.
      await context.read<AuthState>().refresh();
      if (!mounted) return;
    }
    setState(() => _error = friendlyMessage(e));
  }

  @override
  Widget build(BuildContext context) {
    final customer = context.watch<AuthState>().customer;
    final payments = Provider.of<PaymentService>(context, listen: false);
    final provider = customer?.paymentProvider ?? 'mock';
    final fee = _amount ?? customer?.profileFeeInr;
    final result = _result;
    final paid = result?.payment.isPaid ?? false;

    // System back returns whether it got paid, and waits for a call in flight.
    return PopScope<bool>(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop || _busy) return;
        Navigator.of(context).pop(paid);
      },
      child: Scaffold(
        appBar: AppBar(
          title: const Text(S.checkoutTitle),
          leading: BackButton(onPressed: _busy ? null : () => Navigator.of(context).pop(paid)),
        ),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
            children: [
              if (paid)
                _SuccessView(
                  visibility: result!.profile?.visibility,
                  onDone: () => Navigator.of(context).pop(true),
                )
              else ...[
                _AmountCard(fee: fee, profileName: widget.profileName),
                const SizedBox(height: 16),
                if (!payments.canPayInApp(provider))
                  // The Play build says only that — never where else to pay (SPEC §9.20 G).
                  NoticeCard(
                    icon: Icons.schedule_rounded,
                    title: payments.playStore ? S.paymentUnavailable : S.paymentComingSoon,
                    tint: AppColors.warning,
                  )
                else if (provider == 'upi')
                  UpiCheckout(
                    profileId: widget.profileId,
                    fee: fee,
                    onPaid: _apply,
                    onHandOff: _onError,
                  )
                else if (provider == 'phonepe')
                  PhonepeCheckout(
                    profileId: widget.profileId,
                    fee: fee,
                    onPaid: _apply,
                    onHandOff: _onError,
                  )
                else if (provider == 'razorpay') ...[
                  const NoticeCard(
                    icon: Icons.verified_user_outlined,
                    title: S.razorpaySecure,
                    tint: AppColors.success,
                  ),
                  if (_note == _CheckoutNote.cancelled) ...[
                    const SizedBox(height: 16),
                    const NoticeCard(
                      icon: Icons.info_outline_rounded,
                      title: S.paymentCancelled,
                      body: S.paymentCancelledBody,
                      tint: AppColors.muted,
                    ),
                  ],
                  if (_note == _CheckoutNote.failed) ...[
                    const SizedBox(height: 16),
                    NoticeCard(
                      icon: Icons.error_outline_rounded,
                      title: S.razorpayFailedTitle,
                      body: S.razorpayFailedBody,
                      tint: Theme.of(context).colorScheme.error,
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: 16),
                    ErrorBanner(message: _error!),
                  ],
                  const SizedBox(height: 24),
                  FilledButton.icon(
                    onPressed: _busy ? null : _payRazorpay,
                    icon: _busy ? const ButtonSpinner() : const Icon(Icons.lock_rounded),
                    label: Text(
                      _note == _CheckoutNote.failed || _unconfirmed != null || _error != null
                          ? S.tryAgain
                          : S.payFee(fee),
                    ),
                  ),
                ] else ...[
                  const NoticeCard(
                    icon: Icons.science_outlined,
                    title: S.testModeNoCharge,
                    tint: AppColors.success,
                  ),
                  if (result != null && result.payment.isFailed) ...[
                    const SizedBox(height: 16),
                    NoticeCard(
                      icon: Icons.error_outline_rounded,
                      title: S.paymentFailedTitle,
                      body: S.paymentFailedBody,
                      tint: Theme.of(context).colorScheme.error,
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: 16),
                    ErrorBanner(message: _error!),
                  ],
                  const SizedBox(height: 24),
                  FilledButton.icon(
                    onPressed: _busy ? null : () => _pay(),
                    icon: _busy ? const ButtonSpinner() : const Icon(Icons.lock_rounded),
                    label: Text(result != null && result.payment.isFailed ? S.tryAgain : S.payFee(fee)),
                  ),
                  const SizedBox(height: 10),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _pay(simulateFailure: true),
                    child: const Text(S.simulateFailure),
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Amount, what it is for, and the one-line explanation.
class _AmountCard extends StatelessWidget {
  const _AmountCard({required this.fee, required this.profileName});

  final num? fee;
  final String profileName;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 20),
      decoration: BoxDecoration(
        gradient: AppColors.brandGradient,
        borderRadius: BorderRadius.circular(22),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            S.amount.toUpperCase(),
            style: theme.textTheme.labelMedium?.copyWith(
              color: AppColors.goldLight,
              letterSpacing: 1.1,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            S.feeLabel(fee),
            style: const TextStyle(
              fontFamily: AppTheme.displayFont,
              fontSize: 40,
              fontWeight: FontWeight.w600,
              fontVariations: [FontVariation('wght', 600)],
              color: Colors.white,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            profileName.isEmpty ? S.checkoutTitle : S.checkoutFor(profileName),
            style: theme.textTheme.titleMedium?.copyWith(color: Colors.white, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          Text(
            S.checkoutWhat,
            style: theme.textTheme.bodySmall?.copyWith(color: Colors.white.withValues(alpha: 0.8), height: 1.4),
          ),
        ],
      ),
    );
  }
}

/// "Payment successful" + the profile's new state.
class _SuccessView extends StatelessWidget {
  const _SuccessView({required this.visibility, required this.onDone});

  final ProfileVisibility? visibility;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final live = visibility == ProfileVisibility.live;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 32),
        Center(
          child: Container(
            width: 96,
            height: 96,
            decoration: BoxDecoration(color: AppColors.success.withValues(alpha: 0.12), shape: BoxShape.circle),
            alignment: Alignment.center,
            child: const Icon(Icons.check_circle_rounded, size: 52, color: AppColors.success),
          ),
        ),
        const SizedBox(height: 20),
        Text(
          S.paymentSuccessTitle,
          textAlign: TextAlign.center,
          style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 16),
        NoticeCard(
          icon: live ? Icons.visibility_rounded : Icons.hourglass_top_rounded,
          title: live ? S.chipLive : S.chipWaitingForAgent,
          body: live ? S.paymentLiveNow : S.paymentAwaitingApproval,
          tint: live ? AppColors.success : AppColors.warning,
        ),
        const SizedBox(height: 28),
        FilledButton(onPressed: onDone, child: const Text(S.done)),
      ],
    );
  }
}
