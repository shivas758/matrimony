import 'package:flutter/widgets.dart';
import 'package:provider/provider.dart';

import '../config.dart';

/// Which store the build is for (SPEC §9.20 G). A Play Store build
/// (`--dart-define=STORE=play`) offers no UPI payment. Since v3.8 it pays
/// extra communities with PhonePe (SPEC §9.27 C); only while the server
/// takes UPI does the paid community step say that online payment isn't
/// available, and the admin adds extra communities. Provided through
/// Provider so tests can try both builds; without a provider the build flag
/// [kPlayStore] decides.
class StoreConfig {
  const StoreConfig({this.playStore = kPlayStore});

  final bool playStore;

  /// Whether this build hides UPI payments (PhonePe is shown in both builds).
  static bool isPlayStore(BuildContext context) =>
      Provider.of<StoreConfig?>(context, listen: false)?.playStore ?? kPlayStore;
}
