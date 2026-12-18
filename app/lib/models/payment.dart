// Direct UPI payments verified by an admin (SPEC §9.20) and, since v3.8,
// PhonePe payment-gateway payments confirmed automatically (SPEC §9.27).

/// How a payment is made (`provider` on the wire).
class PaymentProvider {
  /// Paid by UPI to the owner's UPI ID; an admin checks the UTR (SPEC §9.20).
  static const upi = 'upi';

  /// Paid on PhonePe's checkout page; the server confirms it with PhonePe and
  /// the community is added at once (SPEC §9.27).
  static const phonepe = 'phonepe';
}

/// The `phonepe` block of a PhonePe payment (SPEC §9.27): the checkout page
/// to open while the order can still be paid, and whether PhonePe runs on
/// its test keys (no real money moves).
class PhonepeInfo {
  const PhonepeInfo({this.checkoutUrl, this.expiresAt, this.environment, this.test = false});

  /// Non-null only while the order can be paid (open and not expired).
  final String? checkoutUrl;
  final DateTime? expiresAt;

  /// `SANDBOX` (test keys) or `PRODUCTION`.
  final String? environment;

  /// PhonePe test keys: no real money is charged.
  final bool test;

  /// Test keys — said on the pay screen and on the admin's rows.
  bool get isTestMode => test || (environment ?? '').toUpperCase() == 'SANDBOX';

  static PhonepeInfo? fromJsonOrNull(Object? j) =>
      j is Map<String, dynamic> ? PhonepeInfo.fromJson(j) : null;

  factory PhonepeInfo.fromJson(Map<String, dynamic> j) => PhonepeInfo(
    checkoutUrl: _str(j['checkout_url']),
    expiresAt: _date(j['expires_at']),
    environment: _str(j['environment']),
    test: j['test'] == true,
  );
}

/// The UPI block on every UPI payment: who to pay, how much, and the
/// `upi://pay?…` link that opens any UPI app (also shown as a QR code).
class UpiInfo {
  const UpiInfo({
    required this.vpa,
    required this.name,
    required this.amountInr,
    required this.uri,
    this.note,
    this.reference,
  });

  final String vpa;
  final String name;
  final int amountInr;
  final String uri;

  /// "Wedbook WB12" — the remark the payer's app puts on the transfer.
  final String? note;

  /// "WB12" — the payment's reference.
  final String? reference;

  static UpiInfo? fromJsonOrNull(Object? j) =>
      j is Map<String, dynamic> && j['uri'] != null ? UpiInfo.fromJson(j) : null;

  factory UpiInfo.fromJson(Map<String, dynamic> j) => UpiInfo(
    vpa: '${j['vpa'] ?? ''}',
    name: '${j['name'] ?? ''}',
    amountInr: _int(j['amount_inr']),
    uri: '${j['uri']}',
    note: j['note'] as String?,
    reference: j['reference'] as String?,
  );
}

/// Payment statuses (SPEC §9.20 A): `created` → `submitted` (the payer
/// entered the UTR) → `paid` (an admin verified it) or `failed` (rejected —
/// the payer may submit a corrected UTR on the same row). `refund_due`: the
/// admin rejected the community request after the money arrived.
class PaymentStatus {
  static const created = 'created';
  static const submitted = 'submitted';
  static const paid = 'paid';
  static const failed = 'failed';
  static const refundDue = 'refund_due';
}

/// The payer's own fee payment (an agent's extra-community fee): a UPI
/// payment an admin verifies (SPEC §9.20), or since v3.8 a PhonePe order
/// (SPEC §9.27) — [provider] says which. Rows without a provider (older
/// servers) are UPI.
class UpiPayment {
  const UpiPayment({
    required this.id,
    required this.status,
    this.provider,
    this.utr,
    this.submittedAt,
    this.rejectReason,
    this.upi,
    this.phonepe,
  });

  final int id;
  final String status;

  /// [PaymentProvider.upi] or [PaymentProvider.phonepe]; null from older servers (UPI).
  final String? provider;
  final String? utr;
  final DateTime? submittedAt;
  final String? rejectReason;
  final UpiInfo? upi;

  /// PhonePe payments only: the checkout page and test mode.
  final PhonepeInfo? phonepe;

  bool get isPhonepe => provider == PaymentProvider.phonepe || phonepe != null;
  bool get isUpi => !isPhonepe;

  bool get isCreated => status == PaymentStatus.created;
  bool get isSubmitted => status == PaymentStatus.submitted;
  bool get isPaid => status == PaymentStatus.paid;
  bool get isFailed => status == PaymentStatus.failed;
  bool get isRefundDue => status == PaymentStatus.refundDue;

  /// A UTR can be (re)submitted only from these (else `409 wrong_status`) —
  /// UPI payments only.
  bool get canSubmit => isUpi && (isCreated || isFailed);

  /// PhonePe on its test keys: no real money is charged.
  bool get isTestMode => phonepe?.isTestMode ?? false;

  static UpiPayment? fromJsonOrNull(Object? j) =>
      j is Map<String, dynamic> && j['id'] != null ? UpiPayment.fromJson(j) : null;

  factory UpiPayment.fromJson(Map<String, dynamic> j) => UpiPayment(
    id: _int(j['id']),
    status: '${j['status']}',
    provider: _str(j['provider']),
    utr: _str(j['utr']),
    submittedAt: _date(j['submitted_at']),
    rejectReason: _str(j['reject_reason']),
    upi: UpiInfo.fromJsonOrNull(j['upi']),
    phonepe: PhonepeInfo.fromJsonOrNull(j['phonepe']),
  );
}

/// What a payment is for.
class PaymentPurpose {
  static const profileRegistration = 'profile_registration';
  static const extraCommunity = 'extra_community';
}

/// One row of the admin's "Payments to verify" list (SPEC §9.20 D): UPI
/// payments, and since v3.8 PhonePe payments that got somewhere (paid,
/// failed, refund due — SPEC §9.27 D). Only submitted UPI rows are decided
/// by an admin; PhonePe confirms its own.
class AdminPayment {
  const AdminPayment({
    required this.id,
    required this.purpose,
    required this.status,
    required this.amountInr,
    this.provider,
    this.test = false,
    this.orderId,
    this.transactionId,
    this.paidAt,
    this.note,
    this.utr,
    this.reference,
    this.submittedAt,
    this.verifiedAt,
    this.rejectReason,
    this.customer,
    this.profile,
    this.agent,
    this.community,
  });

  final int id;
  final String purpose;
  final String status;
  final int amountInr;

  /// [PaymentProvider.upi] or [PaymentProvider.phonepe]; null from older servers (UPI).
  final String? provider;

  /// PhonePe on its test keys: no real money moved.
  final bool test;

  /// PhonePe: our order id and PhonePe's transaction id (to find the payment
  /// in the PhonePe dashboard).
  final String? orderId;
  final String? transactionId;
  final DateTime? paidAt;

  /// The server's note, e.g. "Community request rejected — refund it".
  final String? note;
  final String? utr;
  final String? reference;
  final DateTime? submittedAt;
  final DateTime? verifiedAt;
  final String? rejectReason;
  final PaymentCustomer? customer;
  final PaymentProfile? profile;
  final PaymentAgent? agent;
  final PaymentCommunity? community;

  bool get isPhonepe => provider == PaymentProvider.phonepe;
  bool get isSubmitted => status == PaymentStatus.submitted;
  bool get isPaid => status == PaymentStatus.paid;
  bool get isFailed => status == PaymentStatus.failed;
  bool get isRefundDue => status == PaymentStatus.refundDue;
  bool get isExtraCommunity => purpose == PaymentPurpose.extraCommunity;

  /// Approve / Reject: a UPI payment whose UTR waits for an admin. PhonePe
  /// payments are confirmed by PhonePe — never by hand.
  bool get canDecide => isSubmitted && !isPhonepe;

  factory AdminPayment.fromJson(Map<String, dynamic> j) => AdminPayment(
    id: _int(j['id']),
    purpose: '${j['purpose']}',
    status: '${j['status']}',
    amountInr: _int(j['amount_inr']),
    provider: _str(j['provider']),
    test: j['test'] == true,
    orderId: _str(j['order_id']),
    transactionId: _str(j['transaction_id']),
    paidAt: _date(j['paid_at']),
    note: _str(j['note']),
    utr: _str(j['utr']),
    reference: _str(j['reference']),
    submittedAt: _date(j['submitted_at']),
    verifiedAt: _date(j['verified_at']),
    rejectReason: _str(j['reject_reason']),
    customer: _map(j['customer'], PaymentCustomer.fromJson),
    profile: _map(j['profile'], PaymentProfile.fromJson),
    agent: _map(j['agent'], PaymentAgent.fromJson),
    community: _map(j['community'], PaymentCommunity.fromJson),
  );
}

class PaymentCustomer {
  const PaymentCustomer({required this.id, required this.fullName, this.phone});
  final int id;
  final String fullName;
  final String? phone;

  factory PaymentCustomer.fromJson(Map<String, dynamic> j) => PaymentCustomer(
    id: _int(j['id']),
    fullName: '${j['full_name'] ?? ''}',
    phone: _str(j['phone']),
  );
}

class PaymentProfile {
  const PaymentProfile({required this.id, required this.fullName, this.profileCode});
  final int id;
  final String fullName;

  /// The permanent profile ID — admins may see it (SPEC §9.18 C).
  final String? profileCode;

  factory PaymentProfile.fromJson(Map<String, dynamic> j) => PaymentProfile(
    id: _int(j['id']),
    fullName: '${j['full_name'] ?? ''}',
    profileCode: _str(j['profile_code']),
  );
}

class PaymentAgent {
  const PaymentAgent({required this.id, required this.fullName, this.phone, this.agentCode});
  final int id;
  final String fullName;
  final String? phone;
  final String? agentCode;

  factory PaymentAgent.fromJson(Map<String, dynamic> j) => PaymentAgent(
    id: _int(j['id']),
    fullName: '${j['full_name'] ?? ''}',
    phone: _str(j['phone']),
    agentCode: _str(j['agent_code']),
  );
}

class PaymentCommunity {
  const PaymentCommunity({required this.id, required this.name});
  final int id;
  final String name;

  factory PaymentCommunity.fromJson(Map<String, dynamic> j) =>
      PaymentCommunity(id: _int(j['id']), name: '${j['name'] ?? ''}');
}

int _int(Object? v) => v is num ? v.toInt() : num.tryParse('${v ?? ''}')?.toInt() ?? 0;

String? _str(Object? v) {
  if (v == null) return null;
  final s = '$v'.trim();
  return s.isEmpty ? null : s;
}

DateTime? _date(Object? v) => v == null ? null : DateTime.tryParse('$v')?.toLocal();

T? _map<T>(Object? v, T Function(Map<String, dynamic>) parse) =>
    v is Map<String, dynamic> ? parse(v) : null;
