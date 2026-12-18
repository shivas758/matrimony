import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

/// Opens a payment gateway's checkout page — PhonePe's (SPEC §9.27 B) —
/// behind an interface so the checkout can be tested with a fake.
abstract class CheckoutLauncher {
  /// Opens [url] in an in-app browser tab (a Chrome Custom Tab on Android),
  /// else in the browser. The family pays there and closes the tab to come
  /// back to the app. False when nothing could open it. Never throws.
  Future<bool> open(String url);
}

/// The real thing — `url_launcher`: an in-app browser view first, the
/// external browser as the fallback. Needs the Custom Tabs service and https
/// VIEW in the manifest's `<queries>` on Android 11+.
class UrlCheckoutLauncher implements CheckoutLauncher {
  const UrlCheckoutLauncher();

  @override
  Future<bool> open(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null || !uri.hasScheme) return false;
    try {
      if (await launchUrl(uri, mode: LaunchMode.inAppBrowserView)) return true;
    } catch (e) {
      debugPrint('[checkout] no in-app browser tab: $e');
    }
    try {
      return await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (e) {
      debugPrint('[checkout] could not open the payment page: $e');
      return false;
    }
  }
}
