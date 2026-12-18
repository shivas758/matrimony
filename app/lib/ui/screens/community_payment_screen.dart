import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../models/payment.dart';
import '../../services/admin_service.dart';
import '../../services/api_client.dart';
import '../../services/link_launcher.dart';
import '../../state/store_config.dart';
import '../strings.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/upi_payment.dart';

/// The payment step of a paid community request (SPEC §9.20 C / E, §9.27 C).
///
/// **PhonePe** (the request's fee provider is `phonepe` — both builds, the
/// Play Store one too): *Pay ₹1000 with PhonePe* → the server opens an order
/// → its checkout page opens over the app (a Custom Tab, through the
/// [CheckoutLauncher] from Provider) → the agent pays and closes the page →
/// back in the foreground the app asks the server, which asks PhonePe. Paid:
/// the community is already added. Not confirmed yet: it checks again every
/// [pollInterval], up to [maxPolls] times, then offers *Check again*.
///
/// **UPI** (`upi`, the WhatsApp APK only): pay with a UPI app or the QR code,
/// then enter the 12-digit UTR for an admin to verify. A rejected payment
/// shows the reason and takes a corrected UTR on the same payment. A Play
/// Store build never shows a UPI step (SPEC §9.20 G).
///
/// Pops `true` when a UTR was submitted or the PhonePe payment was confirmed.
class CommunityPaymentScreen extends StatefulWidget {
  const CommunityPaymentScreen({
    super.key,
    required this.request,
    this.headline,
    this.pollInterval = const Duration(seconds: 3),
    this.maxPolls = 10,
  });

  final CommunityRequest request;

  /// "This is your 4th community: one-time fee ₹1000" right after sending.
  final String? headline;

  /// PhonePe: how often to ask again while a payment is not confirmed yet,
  /// and how many times (about 30 s by default) before saying so.
  final Duration pollInterval;
  final int maxPolls;

  @override
  State<CommunityPaymentScreen> createState() => _CommunityPaymentScreenState();
}

/// Where a PhonePe payment stands on this screen.
enum _PhonepeStep {
  /// Nothing opened yet (or the page could not open): *Pay with PhonePe*.
  ready,

  /// PhonePe's page is open; waiting for the agent to come back.
  waiting,

  /// Asking the server (and through it PhonePe).
  checking,

  /// Still not finished after the checks: *Check again* / *Pay with PhonePe*.
  notConfirmed,

  /// PhonePe says it did not go through: *Try again* (a new order).
  failed,

  /// Paid — the community is added.
  paid,
}

class _CommunityPaymentScreenState extends State<CommunityPaymentScreen>
    with WidgetsBindingObserver {
  late CommunityRequest _request = widget.request;
  late UpiPayment? _payment = widget.request.payment;
  bool _submitted = false;

  // ---- PhonePe
  late _PhonepeStep _step = _initialStep();
  bool _busy = false;
  String? _error;

  /// PhonePe's page was opened and the agent has not come back yet …
  bool _awaitingReturn = false;

  /// … and the app has since gone to the background — so the next `resumed`
  /// is the agent closing the page.
  bool _leftApp = false;
  Timer? _pollTimer;
  int _polls = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _pollTimer?.cancel();
    super.dispose();
  }

  _PhonepeStep _initialStep() {
    final p = _payment;
    if (_request.isApproved || (p != null && p.isPhonepe && p.isPaid)) return _PhonepeStep.paid;
    if (p != null && p.isPhonepe && p.isFailed) return _PhonepeStep.failed;
    return _PhonepeStep.ready;
  }

  /// PhonePe pays this request — unless an older UPI payment of it is with
  /// an admin (submitted) or was accepted: then only its state is shown.
  bool get _phonepeMode {
    if (!_request.paysWithPhonepe) return false;
    final p = _payment;
    return p == null || p.isPhonepe || !(p.isSubmitted || p.isPaid);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!_awaitingReturn) return;
    if (state == AppLifecycleState.hidden || state == AppLifecycleState.paused) {
      _leftApp = true;
    } else if (state == AppLifecycleState.resumed && _leftApp) {
      // The agent closed PhonePe's page: did the payment go through?
      _check(poll: true);
    }
  }

  void _stopPolling() {
    _pollTimer?.cancel();
    _pollTimer = null;
  }

  void _markPaid() {
    _step = _PhonepeStep.paid;
    _submitted = true;
    _error = null;
  }

  /// Pay with PhonePe: an order (reused or new) → its checkout page.
  Future<void> _payWithPhonepe() async {
    if (_busy) return;
    _stopPolling();
    _awaitingReturn = false;
    final before = _step == _PhonepeStep.checking || _step == _PhonepeStep.waiting
        ? _PhonepeStep.ready
        : _step;
    final account = context.read<MyAccountService>();
    final launcher =
        Provider.of<CheckoutLauncher?>(context, listen: false) ?? const InAppCheckoutLauncher();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await account.startCommunityCheckout(_request.id);
      if (!mounted) return;
      _request = r;
      _payment = r.payment ?? _payment;
      if (r.isApproved || (r.payment?.isPaid ?? false)) {
        // An earlier order was paid after all — the community is added.
        setState(_markPaid);
        return;
      }
      final url = r.payment?.phonepe?.checkoutUrl;
      final uri = url == null ? null : Uri.tryParse(url);
      if (uri == null) {
        setState(() {
          _step = before;
          _error = S.phonepeCannotOpen;
        });
        return;
      }
      setState(() => _step = _PhonepeStep.waiting);
      _awaitingReturn = true;
      _leftApp = false;
      final opened = await launcher.open(uri);
      if (!mounted || opened) return;
      _awaitingReturn = false;
      setState(() {
        _step = before;
        _error = S.phonepeCannotOpen;
      });
    } on ApiException catch (e) {
      // wrong_status, payment_under_review, payment_provider_error, …
      if (mounted) {
        setState(() {
          _step = before;
          _error = e.message;
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Asks the server whether the payment went through. [poll]: while it is
  /// not confirmed yet, ask again every [CommunityPaymentScreen.pollInterval].
  void _check({required bool poll}) {
    final payment = _payment;
    _awaitingReturn = false;
    _leftApp = false;
    if (payment == null || !payment.isPhonepe) return;
    _stopPolling();
    _polls = 0;
    setState(() {
      _step = _PhonepeStep.checking;
      _error = null;
    });
    _checkOnce(poll: poll);
  }

  Future<void> _checkOnce({required bool poll}) async {
    final payment = _payment;
    if (!mounted || payment == null) return;
    try {
      final result = await context.read<MyAccountService>().confirmCommunityPayment(payment.id);
      if (!mounted || _step != _PhonepeStep.checking) return;
      setState(() {
        _payment = result.payment ?? _payment;
        if (result.request != null) _request = result.request!;
        if (result.isPaid) {
          _markPaid();
        } else if (result.isFailed) {
          _step = _PhonepeStep.failed;
        } else if (poll && _polls < widget.maxPolls) {
          _polls++;
          _pollTimer = Timer(widget.pollInterval, () => _checkOnce(poll: true));
        } else {
          _step = _PhonepeStep.notConfirmed;
        }
      });
    } on ApiException catch (e) {
      if (!mounted || _step != _PhonepeStep.checking) return;
      setState(() {
        _step = _PhonepeStep.notConfirmed;
        _error = e.message;
      });
    }
  }

  // ---- UPI

  Future<void> _submit(String utr) async {
    final payment = _payment!;
    final updated = await context.read<MyAccountService>().submitPayment(payment.id, utr);
    if (!mounted) return;
    setState(() {
      _submitted = true;
      _payment =
          updated ??
          UpiPayment(
            id: payment.id,
            status: PaymentStatus.submitted,
            provider: payment.provider,
            utr: utr,
            submittedAt: DateTime.now(),
            upi: payment.upi,
          );
    });
    showSnack(context, S.paymentSubmitted);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final r = _request;
    final payment = _payment;
    final upi = payment?.upi;
    // Never a UPI step in a Play Store build (SPEC §9.20 G) — PhonePe is fine.
    final playStore = StoreConfig.isPlayStore(context);

    return Scaffold(
      appBar: AppBar(title: const Text(S.payCommunityFee)),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
          children: [
            if (widget.headline != null) ...[
              Text(
                widget.headline!,
                style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 12),
            ],
            if (_phonepeMode)
              ..._phonepeBody(theme)
            else if (payment != null && (payment.isSubmitted || payment.isPaid)) ...[
              PaymentStateNote(status: payment.status, utr: payment.utr),
              const SizedBox(height: 20),
              FilledButton(
                onPressed: () => Navigator.of(context).pop(_submitted),
                child: const Text(S.done),
              ),
            ] else if (playStore)
              const LockNote(text: S.playNoExtraCommunityPayment, title: S.onlinePaymentUnavailable)
            else if (payment == null)
              const ErrorState(message: S.somethingWrong)
            else ...[
              if (payment.isFailed) ...[
                PaymentStateNote(
                  status: payment.status,
                  utr: payment.utr,
                  rejectReason: payment.rejectReason,
                ),
                const SizedBox(height: 14),
              ],
              if (upi != null)
                UpiPayCard(upi: upi, title: S.communityFeeFor(r.communityName))
              else
                const ErrorState(message: S.somethingWrong),
              const SizedBox(height: 20),
              UtrForm(onSubmit: _submit),
            ],
          ],
        ),
      ),
    );
  }

  // ---- PhonePe body

  List<Widget> _phonepeBody(ThemeData theme) {
    final r = _request;
    final test = _payment?.isTestMode ?? false;
    const spinner = SizedBox(
      width: 22,
      height: 22,
      child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white),
    );

    final Widget payButton = FilledButton.icon(
      key: const ValueKey('phonepe-pay'),
      onPressed: _busy ? null : _payWithPhonepe,
      icon: _busy ? spinner : const Icon(Icons.lock_outline_rounded),
      label: Text(S.payWithPhonepe(r.feeInr)),
    );

    final List<Widget> step = switch (_step) {
      _PhonepeStep.paid => [
        _StepNote(
          icon: Icons.check_circle_rounded,
          color: AppColors.success,
          title: S.paymentReceived,
          body: S.communityAdded(r.communityName),
        ),
        const SizedBox(height: 20),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(true),
          child: const Text(S.done),
        ),
      ],
      _PhonepeStep.ready => [payButton],
      _PhonepeStep.waiting => [
        const _StepNote(
          icon: Icons.open_in_new_rounded,
          color: AppColors.navy,
          title: S.phonepeWaiting,
          body: S.phonepeWaitingBody,
        ),
        const SizedBox(height: 16),
        FilledButton(
          onPressed: _busy ? null : () => _check(poll: true),
          child: const Text(S.checkPayment),
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: _busy ? null : _payWithPhonepe,
          child: const Text(S.payWithPhonepeShort),
        ),
      ],
      _PhonepeStep.checking => [
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const SizedBox(
              width: 22,
              height: 22,
              child: CircularProgressIndicator(strokeWidth: 2.5),
            ),
            const SizedBox(width: 12),
            Flexible(child: Text(S.phonepeChecking, style: theme.textTheme.bodyLarge)),
          ],
        ),
      ],
      _PhonepeStep.notConfirmed => [
        const _StepNote(
          icon: Icons.hourglass_top_rounded,
          color: AppColors.warning,
          title: S.phonepeNotConfirmed,
          body: S.phonepeNotConfirmedBody,
        ),
        const SizedBox(height: 16),
        FilledButton(
          onPressed: _busy ? null : () => _check(poll: false),
          child: const Text(S.checkAgain),
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : _payWithPhonepe,
          child: const Text(S.payWithPhonepeShort),
        ),
      ],
      _PhonepeStep.failed => [
        _StepNote(
          icon: Icons.error_outline_rounded,
          color: theme.colorScheme.error,
          title: S.phonepeFailed,
          body: S.phonepeFailedBody,
        ),
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: _busy ? null : _payWithPhonepe,
          icon: _busy ? spinner : const Icon(Icons.refresh_rounded),
          label: const Text(S.tryAgain),
        ),
      ],
    };

    return [
      SurfaceCard(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              S.communityFeeTitle(r.communityName, r.feeInr),
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium?.copyWith(
                color: AppColors.navy,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Padding(
                  padding: EdgeInsets.only(top: 1),
                  child: Icon(Icons.verified_user_outlined, size: 16, color: AppColors.success),
                ),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    S.phonepeSecure,
                    style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.outline),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
      if (test) ...[const SizedBox(height: 10), const _TestModeNote()],
      const SizedBox(height: 16),
      if (_error != null) ...[
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: theme.colorScheme.errorContainer,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Text(_error!, style: TextStyle(color: theme.colorScheme.onErrorContainer)),
        ),
        const SizedBox(height: 14),
      ],
      ...step,
    ];
  }
}

/// A tinted note with an icon, a title and an optional line under it.
class _StepNote extends StatelessWidget {
  const _StepNote({required this.icon, required this.color, required this.title, this.body});

  final IconData icon;
  final Color color;
  final String title;
  final String? body;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 22),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: theme.textTheme.titleSmall?.copyWith(color: color)),
                if (body != null) ...[
                  const SizedBox(height: 2),
                  Text(body!, style: theme.textTheme.bodySmall),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// "PhonePe test mode — no real money is charged" (PhonePe test keys,
/// SPEC §9.27 D).
class _TestModeNote extends StatelessWidget {
  const _TestModeNote();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      key: const ValueKey('phonepe-test-mode'),
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      decoration: BoxDecoration(
        color: AppColors.warning.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.warning.withValues(alpha: 0.35)),
      ),
      child: Row(
        children: [
          const Icon(Icons.science_outlined, size: 18, color: AppColors.warning),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              S.phonepeTestMode,
              style: theme.textTheme.bodySmall?.copyWith(
                color: AppColors.warning,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
