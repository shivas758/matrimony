import 'package:flutter/material.dart';

import '../../models/master_data.dart';
import '../strings.dart';
import '../theme.dart';
import 'common.dart';

/// Search inside long lists of master values (SPEC §9.23 E / §9.24 B) — one
/// widget set for the Browse filter sheet, the four-step profile form and
/// the privacy audience:
///
/// * [SearchableChipGroup] — filter chips with a search field above them once
///   there are more than [kSearchableAfter]; selected chips always stay.
/// * [SearchablePickerField] — a single choice: the field opens
///   [showSingleChoicePicker] (search on top, tap to pick).
/// * [MultiPickerField] — a multi choice: the field opens
///   [showMultiChoicePicker] (search on top, checkboxes, Done).
/// * [FilterChoiceGroup] — a Browse filter: chips for a short list, a
///   [MultiPickerField] with removable chips for a long one.
///
/// Entries under headings (SPEC §9.25 B — the professions, [PickGroup]):
///
/// * [SearchablePickerField.grouped] — the profile form: the sheet lists the
///   entries under heading rows that cannot be picked; the field reads
///   "Heading › Entry".
/// * [GroupedMultiPickerField] — the Browse filter: a heading CAN be ticked
///   ("All of …", a [GroupedSelection.groupIds] entry); its entries then show
///   as included.
///
/// Matching is case-insensitive, anywhere in the name — and in an option's
/// [PickOption.keywords] (a subcaste is also found by its community's name),
/// or, in a grouped list, in its heading (a matching heading keeps all of its
/// entries).

/// Lists longer than this get a search box; shorter ones stay as they are.
const int kSearchableAfter = 8;

/// More than [kSearchableAfter] entries.
bool isLongList(int length) => length > kSearchableAfter;

/// One entry of a long list.
class PickOption {
  const PickOption(this.id, this.label, {this.keywords});

  final int id;

  /// What the person reads.
  final String label;

  /// Other words it can be found by (not shown).
  final String? keywords;

  /// Matches [query] — case-insensitive, anywhere in the label or keywords;
  /// a blank query matches everything.
  bool matches(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return true;
    return label.toLowerCase().contains(q) || (keywords?.toLowerCase().contains(q) ?? false);
  }
}

/// [items] as picker options (label = name).
List<PickOption> pickOptionsOf(Iterable<MasterItem> items) => [for (final i in items) PickOption(i.id, i.name)];

/// The [options] that match [query]; the ids in [keep] (the selected ones)
/// always stay. The original order is kept.
List<PickOption> filterOptions(List<PickOption> options, String query, {Set<int> keep = const {}}) =>
    options.where((o) => keep.contains(o.id) || o.matches(query)).toList();

/// A heading over some entries of a long list (SPEC §9.25 B: the professions
/// under IT & Software, Medical & Healthcare …). Only the Browse filter can
/// take a whole heading; in the profile form it is a section header.
class PickGroup {
  const PickGroup({this.id, required this.label, required this.options});

  /// Null for entries without a heading of their own (listed last); such a
  /// group can never be ticked as a whole.
  final int? id;

  /// The heading; an empty label shows no heading row.
  final String label;
  final List<PickOption> options;

  /// The heading itself matches [query] (case-insensitive, anywhere).
  bool headingMatches(String query) {
    final q = query.trim().toLowerCase();
    return q.isNotEmpty && label.toLowerCase().contains(q);
  }
}

/// [groups] narrowed to [query]: a heading that matches keeps every entry;
/// otherwise only the matching entries stay, under their heading; headings
/// left with nothing are dropped. A blank query keeps everything.
List<PickGroup> filterGroups(List<PickGroup> groups, String query) {
  if (query.trim().isEmpty) return groups;
  return [
    for (final g in groups)
      if (g.headingMatches(query))
        g
      else if (g.options.any((o) => o.matches(query)))
        PickGroup(id: g.id, label: g.label, options: g.options.where((o) => o.matches(query)).toList()),
  ];
}

/// "IT & Software › Software Developer / Engineer" — an entry with its
/// heading, as a grouped field shows the choice.
String groupedLabel(PickGroup group, PickOption option) =>
    group.label.isEmpty ? option.label : '${group.label}$kHeadingSeparator${option.label}';

/// The professions of [masters] under their headings (SPEC §9.25 B), in the
/// server's order; professions whose heading is unknown come last, under
/// "Other professions". Use with [MasterData.hasProfessionGroups] — an older
/// server has no headings, and the plain lists stay.
List<PickGroup> professionPickGroups(MasterData masters) => [
      for (final s in masters.professionSections)
        PickGroup(id: s.group?.id, label: s.group?.name ?? S.otherProfessions, options: pickOptionsOf(s.professions)),
    ];

/// A choice in a grouped list (SPEC §9.25 B): whole headings ([groupIds])
/// and single entries ([ids]).
class GroupedSelection {
  const GroupedSelection({this.groupIds = const {}, this.ids = const {}});

  final Set<int> groupIds;
  final Set<int> ids;

  bool get isEmpty => groupIds.isEmpty && ids.isEmpty;

  /// How many things are ticked (a heading counts once).
  int get count => groupIds.length + ids.length;
}

/// The search box above a long list: a magnifier, the hint and a clear button.
class ListSearchField extends StatelessWidget {
  const ListSearchField({super.key, required this.controller, required this.hint, required this.onChanged});

  final TextEditingController controller;
  final String hint;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) => TextField(
        controller: controller,
        textInputAction: TextInputAction.search,
        autocorrect: false,
        onChanged: onChanged,
        decoration: InputDecoration(
          isDense: true,
          hintText: hint,
          prefixIcon: const Icon(Icons.search_rounded),
          suffixIcon: ValueListenableBuilder<TextEditingValue>(
            valueListenable: controller,
            builder: (_, value, _) => value.text.isEmpty
                ? const SizedBox.shrink()
                : IconButton(
                    tooltip: S.clear,
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () {
                      controller.clear();
                      onChanged('');
                    },
                  ),
          ),
        ),
      );
}

/// A titled group of filter chips (the Browse filter sheet). With more than
/// [kSearchableAfter] options a search field sits above the chips: typing
/// keeps only the matching ones, and the selected ones always stay visible.
class SearchableChipGroup extends StatefulWidget {
  const SearchableChipGroup({
    super.key,
    required this.title,
    required this.options,
    required this.selected,
    required this.onToggle,
  });

  final String title;
  final List<PickOption> options;
  final Set<int> selected;
  final ValueChanged<int> onToggle;

  @override
  State<SearchableChipGroup> createState() => _SearchableChipGroupState();
}

class _SearchableChipGroupState extends State<SearchableChipGroup> {
  final _search = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.options.isEmpty) return const SizedBox.shrink();
    final searchable = isLongList(widget.options.length);
    final shown = searchable ? filterOptions(widget.options, _query, keep: widget.selected) : widget.options;
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(widget.title),
        if (searchable) ...[
          ListSearchField(
            controller: _search,
            hint: S.searchIn(widget.title),
            onChanged: (q) => setState(() => _query = q),
          ),
          const SizedBox(height: 10),
        ],
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final o in shown)
              FilterChip(
                label: Text(o.label),
                selected: widget.selected.contains(o.id),
                onSelected: (_) => widget.onToggle(o.id),
              ),
          ],
        ),
        if (searchable && !shown.any((o) => !widget.selected.contains(o.id)) && _query.trim().isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(S.nothingMatches, style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.outline)),
          ),
        const SizedBox(height: 20),
      ],
    );
  }
}

/// What a single-choice picker gave back: [id], or null when the choice was
/// cleared. (Dismissing the sheet gives no [PickResult] at all.)
class PickResult {
  const PickResult(this.id);

  final int? id;
}

/// A bottom sheet with a search field and the filtered list; tap an entry to
/// pick it. *Clear* (when [allowClear] and something is picked) empties the
/// choice. Null when dismissed.
Future<PickResult?> showSingleChoicePicker(
  BuildContext context, {
  required String title,
  required List<PickOption> options,
  int? selected,
  bool allowClear = true,
}) =>
    showModalBottomSheet<PickResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _PickerSheet(
        title: title,
        options: options,
        selected: {?selected},
        multi: false,
        allowClear: allowClear,
      ),
    );

/// A bottom sheet with a search field, the filtered list with checkboxes and
/// *Done*. Gives the new selection; null when dismissed.
Future<Set<int>?> showMultiChoicePicker(
  BuildContext context, {
  required String title,
  required List<PickOption> options,
  required Set<int> selected,
}) =>
    showModalBottomSheet<Set<int>>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _PickerSheet(title: title, options: options, selected: selected, multi: true),
    );

class _PickerSheet extends StatefulWidget {
  const _PickerSheet({
    required this.title,
    required this.options,
    required this.selected,
    required this.multi,
    this.allowClear = true,
  });

  final String title;
  final List<PickOption> options;
  final Set<int> selected;
  final bool multi;
  final bool allowClear;

  @override
  State<_PickerSheet> createState() => _PickerSheetState();
}

class _PickerSheetState extends State<_PickerSheet> {
  final _search = TextEditingController();
  late final Set<int> _selected = {...widget.selected};
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final shown = filterOptions(widget.options, _query);
    final canClear = widget.multi ? _selected.isNotEmpty : widget.allowClear && _selected.isNotEmpty;
    return FractionallySizedBox(
      heightFactor: 0.85,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 12, 4),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(widget.title, style: theme.textTheme.titleLarge?.copyWith(color: AppColors.wine)),
                      if (widget.multi && _selected.isNotEmpty)
                        Text(
                          S.selectedCount(_selected.length),
                          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.outline),
                        ),
                    ],
                  ),
                ),
                if (canClear)
                  TextButton(
                    onPressed: () => widget.multi
                        ? setState(_selected.clear)
                        : Navigator.of(context).pop(const PickResult(null)),
                    child: Text(widget.multi ? S.clearAll : S.clear),
                  ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            child: ListSearchField(
              controller: _search,
              hint: S.searchIn(widget.title),
              onChanged: (q) => setState(() => _query = q),
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: shown.isEmpty
                ? Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      S.nothingMatches,
                      textAlign: TextAlign.center,
                      style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.outline),
                    ),
                  )
                : ListView.builder(
                    keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                    itemCount: shown.length,
                    itemBuilder: (_, i) {
                      final o = shown[i];
                      final on = _selected.contains(o.id);
                      if (widget.multi) {
                        return CheckboxListTile(
                          dense: true,
                          value: on,
                          title: Text(o.label),
                          onChanged: (v) => setState(() => v == true ? _selected.add(o.id) : _selected.remove(o.id)),
                        );
                      }
                      return ListTile(
                        dense: true,
                        selected: on,
                        title: Text(o.label),
                        trailing: on ? const Icon(Icons.check_rounded, color: AppColors.wine) : null,
                        onTap: () => Navigator.of(context).pop(PickResult(o.id)),
                      );
                    },
                  ),
          ),
          if (widget.multi)
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: FilledButton(
                  onPressed: () => Navigator.of(context).pop(<int>{..._selected}),
                  child: const Text(S.done),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// [showSingleChoicePicker] for entries under headings (SPEC §9.25 B — the
/// profile form's profession): the headings are section headers that cannot
/// be picked; tap an entry to pick it. Null when dismissed.
Future<PickResult?> showGroupedSingleChoicePicker(
  BuildContext context, {
  required String title,
  required List<PickGroup> groups,
  int? selected,
  bool allowClear = true,
}) =>
    showModalBottomSheet<PickResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _GroupedPickerSheet(
        title: title,
        groups: groups,
        selection: GroupedSelection(ids: {?selected}),
        multi: false,
        allowClear: allowClear,
      ),
    );

/// [showMultiChoicePicker] for entries under headings (SPEC §9.25 B — the
/// Browse profession filter): checkboxes, and a heading can be ticked too
/// ("All of …") — its entries then show as included. Gives the new
/// selection; null when dismissed.
Future<GroupedSelection?> showGroupedMultiChoicePicker(
  BuildContext context, {
  required String title,
  required List<PickGroup> groups,
  required GroupedSelection selection,
}) =>
    showModalBottomSheet<GroupedSelection>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _GroupedPickerSheet(title: title, groups: groups, selection: selection, multi: true),
    );

class _GroupedPickerSheet extends StatefulWidget {
  const _GroupedPickerSheet({
    required this.title,
    required this.groups,
    required this.selection,
    required this.multi,
    this.allowClear = true,
  });

  final String title;
  final List<PickGroup> groups;
  final GroupedSelection selection;
  final bool multi;
  final bool allowClear;

  @override
  State<_GroupedPickerSheet> createState() => _GroupedPickerSheetState();
}

class _GroupedPickerSheetState extends State<_GroupedPickerSheet> {
  final _search = TextEditingController();
  late final Set<int> _groupIds = {...widget.selection.groupIds};
  late final Set<int> _ids = {...widget.selection.ids};
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  /// Ticking a heading takes all of it — the entries picked one by one under
  /// it are covered, so they are let go (no double chips).
  void _toggleGroup(int groupId, bool on) => setState(() {
        if (!on) {
          _groupIds.remove(groupId);
          return;
        }
        _groupIds.add(groupId);
        for (final g in widget.groups) {
          if (g.id == groupId) _ids.removeAll(g.options.map((o) => o.id));
        }
      });

  Widget _heading(PickGroup g, ThemeData theme) {
    final style = theme.textTheme.titleSmall?.copyWith(color: AppColors.wine, fontWeight: FontWeight.w700);
    if (widget.multi && g.id != null) {
      return CheckboxListTile(
        dense: true,
        tileColor: AppColors.creamDeep,
        value: _groupIds.contains(g.id),
        title: Text(S.allOf(g.label), style: style),
        onChanged: (v) => _toggleGroup(g.id!, v == true),
      );
    }
    // A section header: no tap, no ripple.
    return Semantics(
      header: true,
      child: Container(
        color: AppColors.creamDeep,
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
        child: Text(g.label, style: style),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final shown = filterGroups(widget.groups, _query);
    final rows = <(PickGroup, PickOption?)>[
      for (final g in shown) ...[
        if (g.label.isNotEmpty) (g, null),
        for (final o in g.options) (g, o),
      ],
    ];
    final count = _groupIds.length + _ids.length;
    final canClear = count > 0 && (widget.multi || widget.allowClear);
    // Entries sit a little in from their heading.
    const entryPadding = EdgeInsetsDirectional.only(start: 28, end: 16);
    return FractionallySizedBox(
      heightFactor: 0.85,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 12, 4),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(widget.title, style: theme.textTheme.titleLarge?.copyWith(color: AppColors.wine)),
                      if (widget.multi && count > 0)
                        Text(
                          S.selectedCount(count),
                          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.outline),
                        ),
                    ],
                  ),
                ),
                if (canClear)
                  TextButton(
                    onPressed: () => widget.multi
                        ? setState(() {
                            _groupIds.clear();
                            _ids.clear();
                          })
                        : Navigator.of(context).pop(const PickResult(null)),
                    child: Text(widget.multi ? S.clearAll : S.clear),
                  ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            child: ListSearchField(
              controller: _search,
              hint: S.searchIn(widget.title),
              onChanged: (q) => setState(() => _query = q),
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: rows.isEmpty
                ? Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      S.nothingMatches,
                      textAlign: TextAlign.center,
                      style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.outline),
                    ),
                  )
                : ListView.builder(
                    keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                    itemCount: rows.length,
                    itemBuilder: (_, i) {
                      final (g, o) = rows[i];
                      if (o == null) return _heading(g, theme);
                      if (widget.multi) {
                        // Under a ticked heading: included, and not undone one by one.
                        final covered = g.id != null && _groupIds.contains(g.id);
                        return CheckboxListTile(
                          dense: true,
                          contentPadding: entryPadding,
                          value: covered || _ids.contains(o.id),
                          title: Text(o.label),
                          onChanged: covered
                              ? null
                              : (v) => setState(() => v == true ? _ids.add(o.id) : _ids.remove(o.id)),
                        );
                      }
                      final on = _ids.contains(o.id);
                      return ListTile(
                        dense: true,
                        contentPadding: entryPadding,
                        selected: on,
                        title: Text(o.label),
                        trailing: on ? const Icon(Icons.check_rounded, color: AppColors.wine) : null,
                        onTap: () => Navigator.of(context).pop(PickResult(o.id)),
                      );
                    },
                  ),
          ),
          if (widget.multi)
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: FilledButton(
                  onPressed: () => Navigator.of(context).pop(GroupedSelection(groupIds: {..._groupIds}, ids: {..._ids})),
                  child: const Text(S.done),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A single choice of a long list inside a form: looks like the dropdown,
/// opens [showSingleChoicePicker]. A [FormField], so a required choice
/// ([validator]) shows its message like any other field.
class SearchablePickerField extends StatelessWidget {
  const SearchablePickerField({
    super.key,
    required this.label,
    required this.options,
    required this.value,
    required this.onChanged,
    this.icon,
    this.validator,
    this.pickerTitle,
  }) : groups = null;

  /// Entries under headings that cannot be picked themselves (SPEC §9.25 B —
  /// the profession): the sheet shows the headings as section headers,
  /// search finds an entry by its own name or its heading's, and the field
  /// reads "Heading › Entry" (on two lines when long).
  SearchablePickerField.grouped({
    super.key,
    required this.label,
    required List<PickGroup> this.groups,
    required this.value,
    required this.onChanged,
    this.icon,
    this.validator,
    this.pickerTitle,
  }) : options = [for (final g in groups) ...g.options];

  final String label;
  final List<PickOption> options;

  /// Set by [SearchablePickerField.grouped]; [options] are then its entries.
  final List<PickGroup>? groups;
  final int? value;
  final ValueChanged<int?> onChanged;
  final IconData? icon;
  final FormFieldValidator<int>? validator;

  /// The sheet's title; [label] without a trailing "*" when null.
  final String? pickerTitle;

  @override
  Widget build(BuildContext context) {
    // A stale id that is no longer in the list reads as nothing picked.
    String? labelOf(int? id) {
      for (final g in groups ?? const <PickGroup>[]) {
        for (final o in g.options) {
          if (o.id == id) return groupedLabel(g, o);
        }
      }
      for (final o in options) {
        if (o.id == id) return o.label;
      }
      return null;
    }

    final current = labelOf(value);
    final safeValue = current == null ? null : value;
    final grouped = groups;
    return FormField<int>(
      // Re-created when the value is set from code (a FormField reads its
      // initial value once) — the same as the plain dropdown.
      key: ValueKey('$label:${safeValue ?? 0}:${options.length}'),
      initialValue: safeValue,
      validator: validator,
      builder: (field) => InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () async {
          final title = pickerTitle ?? label.replaceAll(RegExp(r'\s*\*$'), '');
          final sheet = grouped == null
              ? showSingleChoicePicker(context, title: title, options: options, selected: safeValue)
              : showGroupedSingleChoicePicker(context, title: title, groups: grouped, selected: safeValue);
          final picked = await sheet;
          if (picked == null) return;
          field.didChange(picked.id);
          onChanged(picked.id);
        },
        child: InputDecorator(
          isEmpty: current == null,
          decoration: InputDecoration(
            labelText: label,
            prefixIcon: icon == null ? null : Icon(icon),
            suffixIcon: const Icon(Icons.arrow_drop_down_rounded),
            errorText: field.errorText,
            errorMaxLines: 2,
          ),
          // "Heading › Entry" may need the second line.
          child: Text(current ?? '', maxLines: grouped == null ? 1 : 2, overflow: TextOverflow.ellipsis),
        ),
      ),
    );
  }
}

/// A multi choice of a long list: the picked names (or [hint]) in a field
/// that opens [showMultiChoicePicker]. With [removableChips] (the Browse
/// filters, SPEC §9.24 B) the picked values show as small chips, each with
/// its own ×, and a × at the end of the field clears them all.
class MultiPickerField extends StatelessWidget {
  const MultiPickerField({
    super.key,
    required this.title,
    required this.options,
    required this.selected,
    required this.onChanged,
    required this.hint,
    this.icon,
    this.label,
    this.removableChips = false,
  });

  /// The sheet's title.
  final String title;
  final List<PickOption> options;
  final Set<int> selected;
  final ValueChanged<Set<int>> onChanged;
  final String hint;
  final IconData? icon;

  /// The field's own label, when it has one.
  final String? label;

  /// Picked values as removable chips instead of one comma-separated line.
  final bool removableChips;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final picked = [for (final o in options) if (selected.contains(o.id)) o];
    final empty = picked.isEmpty;
    final chips = removableChips && !empty;
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () async {
        final next = await showMultiChoicePicker(context, title: title, options: options, selected: selected);
        if (next != null) onChanged(next);
      },
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          prefixIcon: icon == null ? null : Icon(icon),
          suffixIcon: chips
              ? IconButton(
                  tooltip: S.clear,
                  icon: const Icon(Icons.close_rounded),
                  onPressed: () => onChanged(<int>{}),
                )
              : const Icon(Icons.arrow_drop_down_rounded),
        ),
        child: chips
            ? Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  // Tapping a chip itself opens the picker (the field's tap);
                  // its × removes just that value.
                  for (final o in picked)
                    InputChip(
                      label: Text(o.label),
                      onDeleted: () => onChanged({...selected}..remove(o.id)),
                      deleteButtonTooltipMessage: S.removeValue(o.label),
                      visualDensity: VisualDensity.compact,
                      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                ],
              )
            : Text(
                empty ? hint : picked.map((o) => o.label).join(', '),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(color: empty ? theme.colorScheme.outline : null),
              ),
      ),
    );
  }
}

/// One multi-choice filter of the Browse sheet (SPEC §9.24 B), in the
/// profile form's format: up to [kSearchableAfter] values stay plain chips
/// ([SearchableChipGroup]); a longer list is one compact
/// [MultiPickerField] — "Any" or the chosen values as removable chips — that
/// opens the picker sheet (search, checkboxes, Clear all, Done), so the
/// filter sheet no longer grows with the master lists. An empty list shows
/// nothing.
class FilterChoiceGroup extends StatelessWidget {
  const FilterChoiceGroup({
    super.key,
    required this.title,
    required this.options,
    required this.selected,
    required this.onChanged,
    this.icon,
    this.hint = S.anyValue,
  });

  /// The section heading and the picker sheet's title.
  final String title;
  final List<PickOption> options;
  final Set<int> selected;

  /// The whole new selection.
  final ValueChanged<Set<int>> onChanged;

  /// The picker field's icon (long lists only).
  final IconData? icon;

  /// What the picker field reads while nothing is chosen.
  final String hint;

  @override
  Widget build(BuildContext context) {
    if (options.isEmpty) return const SizedBox.shrink();
    if (!isLongList(options.length)) {
      return SearchableChipGroup(
        title: title,
        options: options,
        selected: selected,
        onToggle: (id) => onChanged(selected.contains(id) ? ({...selected}..remove(id)) : {...selected, id}),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SectionHeader(title),
        MultiPickerField(
          title: title,
          hint: hint,
          icon: icon,
          options: options,
          selected: selected,
          onChanged: onChanged,
          removableChips: true,
        ),
        const SizedBox(height: 20),
      ],
    );
  }
}

/// The Browse filter over entries under headings (SPEC §9.25 B — the
/// professions): "Any", or the choice as removable chips — "IT & Software
/// (all)" for a whole heading, the entry's own name otherwise. Tapping it
/// opens [showGroupedMultiChoicePicker]; a chip's × removes that one, the ×
/// at the end clears them all. Ids no longer in [groups] are not shown.
class GroupedMultiPickerField extends StatelessWidget {
  const GroupedMultiPickerField({
    super.key,
    required this.title,
    required this.groups,
    required this.selection,
    required this.onChanged,
    this.hint = S.anyValue,
    this.icon,
  });

  /// The picker sheet's title.
  final String title;
  final List<PickGroup> groups;
  final GroupedSelection selection;
  final ValueChanged<GroupedSelection> onChanged;
  final String hint;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final pickedGroups = [for (final g in groups) if (g.id != null && selection.groupIds.contains(g.id)) g];
    final pickedEntries = [
      for (final g in groups)
        for (final o in g.options)
          if (selection.ids.contains(o.id)) o,
    ];
    final empty = pickedGroups.isEmpty && pickedEntries.isEmpty;

    Widget chip(String label, VoidCallback onDeleted) => InputChip(
          // A long name ends in "…" rather than pushing past the field.
          label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
          onDeleted: onDeleted,
          deleteButtonTooltipMessage: S.removeValue(label),
          visualDensity: VisualDensity.compact,
          materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
        );

    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () async {
        final next = await showGroupedMultiChoicePicker(context, title: title, groups: groups, selection: selection);
        if (next != null) onChanged(next);
      },
      child: InputDecorator(
        decoration: InputDecoration(
          prefixIcon: icon == null ? null : Icon(icon),
          suffixIcon: empty
              ? const Icon(Icons.arrow_drop_down_rounded)
              : IconButton(
                  tooltip: S.clear,
                  icon: const Icon(Icons.close_rounded),
                  onPressed: () => onChanged(const GroupedSelection()),
                ),
        ),
        child: empty
            ? Text(hint, style: TextStyle(color: theme.colorScheme.outline))
            : Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  // Tapping a chip itself opens the picker (the field's tap).
                  for (final g in pickedGroups)
                    chip(
                      S.headingAll(g.label),
                      () => onChanged(
                        GroupedSelection(groupIds: {...selection.groupIds}..remove(g.id), ids: selection.ids),
                      ),
                    ),
                  for (final o in pickedEntries)
                    chip(
                      o.label,
                      () => onChanged(GroupedSelection(groupIds: selection.groupIds, ids: {...selection.ids}..remove(o.id))),
                    ),
                ],
              ),
      ),
    );
  }
}
