import 'dart:async';

import 'package:flutter/foundation.dart';

import '../config.dart';
import '../models/profile.dart';
import '../services/api_client.dart';
import '../services/profile_service.dart';
import 'browse_filters.dart';

/// Paginated Browse list + filters + debounced search (SPEC §9.11 Gandharva 3).
///
/// The server answers with `access` (SPEC §9.12): 'guest' → locked teaser
/// cards (no name; no name search), 'full' → normal cards.
/// Once the family has added its profile the server shows only the other
/// gender (`gender_locked`, SPEC §9.27 F) — [genderLocked], no Bride / Groom
/// choice.
/// A 403 `account_*` (suspended) is a state of its own rather than an error.
class BrowseState extends ChangeNotifier {
  BrowseState(this._service);

  final ProfileService _service;

  BrowseFilters _filters = BrowseFilters.empty;
  final List<Profile> _profiles = [];

  /// Interest changes made on the detail screen, so list cards update
  /// without reloading the whole list. Cleared on every reload.
  final Map<int, ({String? status, bool interested})> _interestOverrides = {};

  bool _loading = false;
  bool _loadingMore = false;
  bool _started = false;
  int? _customerId;
  String? _error;
  String? _blockedCode;
  int _page = 1;
  int _total = 0;
  String? _access;
  bool _genderLocked = false;
  Timer? _searchDebounce;

  /// Bumped by every (re)load so an older answer still on its way is dropped.
  int _loadGen = 0;

  /// My own profile's gender as last seen ([syncOwnGender]), per customer.
  int? _ownGenderCustomer;
  String? _ownGender;

  BrowseFilters get filters => _filters;
  List<Profile> get profiles => List.unmodifiable(_profiles);
  bool get loading => _loading;
  bool get loadingMore => _loadingMore;
  String? get error => _error;

  /// `account_suspended` etc. (403).
  String? get blockedCode => _blockedCode;
  int get total => _total;
  bool get hasMore => _profiles.length < _total;

  /// The access level of the last answer; null before the first one.
  String? get access => _access;
  bool get isGuest => _access != 'full';
  bool get isEmpty => !_loading && _error == null && _blockedCode == null && _profiles.isEmpty;

  /// The family has added its profile: only the other gender is shown —
  /// [filters]' gender, no Bride / Groom choice (SPEC §9.27 F).
  bool get genderLocked => _genderLocked;

  /// Loads once per signed-in customer; a different customer starts clean.
  Future<void> ensureLoaded(int customerId) async {
    if (_started && _customerId == customerId) return;
    _customerId = customerId;
    _started = true;
    _filters = BrowseFilters.empty;
    _access = null;
    _genderLocked = false;
    await _load(reset: true);
  }

  /// The account's access changed (e.g. approval + payment unlocked it):
  /// reload so the cards switch between guest and full. Search and the
  /// gender default start fresh.
  Future<void> syncAccess(String accountAccess) async {
    if (!_started || _loading || _access == null || _access == accountAccess) return;
    _filters = _filters.copyWith(clearGender: true, clearQuery: true);
    await _load(reset: true);
  }

  /// [customerId]'s own profile gender — 'bride' / 'groom', null without a
  /// profile. The first call for a customer only records it; a different one
  /// later (the family added or deleted its profile, or changed its gender)
  /// reloads at once: the server now shows only the other gender, or both
  /// again (SPEC §9.27 F).
  Future<void> syncOwnGender(int customerId, String? gender) async {
    final changed = _ownGenderCustomer == customerId && _ownGender != gender;
    _ownGenderCustomer = customerId;
    _ownGender = gender;
    if (!changed || !_started || _customerId != customerId) return;
    // Show the new state straight away; the answer confirms it.
    _genderLocked = gender != null;
    _filters = gender == null
        ? _filters.copyWith(clearGender: true)
        : _filters.copyWith(gender: gender == 'bride' ? 'groom' : 'bride');
    await _load(reset: true);
  }

  Future<void> refresh() => _load(reset: true);

  Future<void> setFilters(BrowseFilters next) async {
    _filters = next;
    await _load(reset: true);
  }

  /// Bride / Groom toggle; tapping the selected one again clears it. Not
  /// while the gender is locked.
  Future<void> setGender(String? gender) async {
    if (_genderLocked) return;
    await setFilters(gender == null ? _filters.copyWith(clearGender: true) : _filters.copyWith(gender: gender));
  }

  /// Debounced so typing in the search box doesn't hammer the API.
  void setSearch(String text) {
    _searchDebounce?.cancel();
    final trimmed = text.trim();
    if ((_filters.query ?? '') == trimmed) return;
    _searchDebounce = Timer(const Duration(milliseconds: 350), () {
      _filters = _filters.copyWith(query: trimmed, clearQuery: trimmed.isEmpty);
      _load(reset: true);
    });
  }

  Future<void> setSort(String sort) => setFilters(_filters.copyWith(sort: sort));

  Map<String, dynamic> _query(int page) {
    final f = isGuest ? _filters.forGuest() : _filters;
    return f.toQuery(page: page, limit: AppConfig.pageSize);
  }

  Future<void> loadMore() async {
    if (_loading || _loadingMore || !hasMore) return;
    _loadingMore = true;
    notifyListeners();
    final gen = _loadGen;
    try {
      final page = await _service.list(_query(_page + 1));
      // Reloaded meanwhile — this page belongs to the old list.
      if (gen != _loadGen) return;
      _page += 1;
      _total = page.total;
      _profiles.addAll(page.profiles);
    } on ApiException catch (e) {
      _error = e.message;
    } finally {
      _loadingMore = false;
      notifyListeners();
    }
  }

  /// A profile I just blocked (SPEC §9.22 B) leaves the list at once.
  void removeProfile(int profileId) {
    final before = _profiles.length;
    _profiles.removeWhere((p) => p.id == profileId);
    if (_profiles.length == before) return;
    if (_total > 0) _total -= 1;
    _interestOverrides.remove(profileId);
    notifyListeners();
  }

  /// Records an interest change made on the detail screen.
  void noteInterest(int profileId, {String? status, required bool interested}) {
    _interestOverrides[profileId] = (status: status, interested: interested);
    notifyListeners();
  }

  /// Whether the card should show the "Interested" chip.
  bool isInterested(Profile p) => _interestOverrides[p.id]?.interested ?? p.isInterested;

  String? interestStatusOf(Profile p) {
    final o = _interestOverrides[p.id];
    return o == null ? p.interestStatus : o.status;
  }

  Future<void> _load({bool reset = false}) async {
    final gen = ++_loadGen;
    if (reset) {
      _page = 1;
      _profiles.clear();
      _interestOverrides.clear();
    }
    _loading = true;
    _error = null;
    _blockedCode = null;
    notifyListeners();
    try {
      final page = await _service.list(_query(_page));
      // A newer load (filters changed, my profile added …) replaced this one.
      if (gen != _loadGen) return;
      _access = page.access;
      _total = page.total;
      _genderLocked = page.genderLocked;
      if (page.genderLocked) {
        // I have added my profile: only the other gender, whatever was
        // chosen (SPEC §9.27 F).
        _filters = _filters.copyWith(gender: page.gender);
      } else if (_filters.gender == null && page.gender != null) {
        // The server's default — show it on the toggle.
        _filters = _filters.copyWith(gender: page.gender);
      }
      _profiles
        ..clear()
        ..addAll(page.profiles);
    } on ApiException catch (e) {
      if (gen != _loadGen) return;
      if (e.isAccountBlocked) {
        _blockedCode = e.code;
      } else {
        _error = e.message;
      }
    } finally {
      if (gen == _loadGen) {
        _loading = false;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    super.dispose();
  }
}
