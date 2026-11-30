import 'package:flutter/material.dart';

import '../../models/master_data.dart';
import '../strings.dart';
import '../theme.dart';
import 'searchable_lists.dart';

/// Pickers for a list grouped under headings — the professions under their
/// headings (SPEC §9.25 B):
///
/// - [GroupedSelectField] + [showGroupedSinglePickerSheet] — the profile form:
///   one value; the heading rows are section headers and cannot be picked.
/// - [showGroupedMultiPickerSheet] + [PickerChipsField] — the filters: several
///   values, and a whole heading can be ticked ("All of IT & Software"); its
///   options then show as included.
///
/// The search box matches an option **or** its heading (case-insensitive,
/// anywhere). Results stay under their heading; a heading that matches brings
/// all of its options.

/// One heading and its options, in display order.
class PickerGroup {
  const PickerGroup(this.id, this.label, this.options);

  /// The heading's id; null for the trailing section of options without a
  /// heading, which is never tickable.
  final int? id;
  final String label;
  final List<PickerOption> options;

  /// The heading's own name matches [query] (case-insensitive, anywhere).
  bool matches(String query) {
    final q = query.trim().toLowerCase();
    return q.isNotEmpty && label.toLowerCase().contains(q);
  }
}

/// A multi choice of the grouped picker: whole headings and single options.
class GroupedSelection {
  const GroupedSelection({this.groups = const {}, this.options = const {}});

  final Set<int> groups;
  final Set<int> options;

  bool get isEmpty => groups.isEmpty && options.isEmpty;
}

/// The professions under their headings (SPEC §9.25 B) as picker groups;
/// professions without a heading come last under "Other professions".
List<PickerGroup> professionPickerGroups(MasterData m) => [
      for (final s in m.professionSections())
        PickerGroup(s.group?.id, s.group?.name ?? S.otherProfessions, masterOptions(s.professions)),
    ];

/// The groups matching [query], in their original order:
/// - a heading that matches keeps all of its options;
/// - otherwise only its matching options (plus those in [keep]) stay, and
///   the heading stays when any of them do or it is in [keepGroups].
/// An empty query returns [groups] unchanged.
List<PickerGroup> filterPickerGroups(
  List<PickerGroup> groups,
  String query, {
  Set<int> keep = const {},
  Set<int> keepGroups = const {},
}) {
  if (query.trim().isEmpty) return groups;
  final out = <PickerGroup>[];
  for (final g in groups) {
    if (g.matches(query)) {
      out.add(g);
      continue;
    }
    final options = filterPickerOptions(g.options, query, keep: keep);
    if (options.isNotEmpty || (g.id != null && keepGroups.contains(g.id))) {
      out.add(PickerGroup(g.id, g.label, options));
    }
  }
  return out;
}

/// "IT & Software › Software Developer / Engineer" for the option [id]; just
/// the option when it has no heading. Null when [id] is not in [groups].
String? groupedOptionLabel(List<PickerGroup> groups, int? id) {
  if (id == null) return null;
  for (final g in groups) {
    for (final o in g.options) {
      if (o.id == id) return g.id == null ? o.label : '${g.label} › ${o.label}';
    }
  }
  return null;
}

// ============================================================== picker sheets

/// Single choice: tap an option. The heading rows cannot be picked. With
/// [allowClear] a "None" row clears the value. Null when dismissed.
Future<PickResult?> showGroupedSinglePickerSheet(
  BuildContext context, {
  required String title,
  required List<PickerGroup> groups,
  int? selected,
  bool allowClear = false,
}) =>
    showModalBottomSheet<PickResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => GroupedPickerSheet(
        title: plainFieldLabel(title),
        groups: groups,
        selected: {?selected},
        multi: false,
        allowClear: allowClear,
      ),
    );

/// Multi choice: checkboxes for the options and for whole headings, + Done.
/// The new selection, or null when dismissed.
Future<GroupedSelection?> showGroupedMultiPickerSheet(
  BuildContext context, {
  required String title,
  required List<PickerGroup> groups,
  required GroupedSelection selected,
}) =>
    showModalBottomSheet<GroupedSelection>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => GroupedPickerSheet(
        title: plainFieldLabel(title),
        groups: groups,
        selected: selected.options,
        selectedGroups: selected.groups,
        multi: true,
      ),
    );

/// The sheet behind [showGroupedSinglePickerSheet] /
/// [showGroupedMultiPickerSheet]: title, search, the grouped list, and Done
/// (multi). Rows are keyed `pick-group-<id>` (headings; `pick-group-other`
/// for the section without a heading) and `pick-<id>` (options). Public for
/// tests.
class GroupedPickerSheet extends StatefulWidget {
  const GroupedPickerSheet({
    super.key,
    required this.title,
    required this.groups,
    required this.selected,
    required this.multi,
    this.selectedGroups = const {},
    this.allowClear = false,
  });

  final String title;
  final List<PickerGroup> groups;
  final Set<int> selected;
  final Set<int> selectedGroups;
  final bool multi;
  final bool allowClear;

  @override
  State<GroupedPickerSheet> createState() => _GroupedPickerSheetState();
}

class _GroupedPickerSheetState extends State<GroupedPickerSheet> {
  final _search = TextEditingController();
  late final Set<int> _selected = {...widget.selected};
  late final Set<int> _groups = {...widget.selectedGroups};

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  bool get _anything => _selected.isNotEmpty || _groups.isNotEmpty;

  /// Ticking a heading takes in all of its options, so single ticks under it
  /// are dropped — one chip ("IT & Software (all)") instead of many.
  void _toggleGroup(int id, bool on) => setState(() {
        if (!on) {
          _groups.remove(id);
          return;
        }
        _groups.add(id);
        for (final g in widget.groups) {
          if (g.id == id) _selected.removeAll(g.options.map((o) => o.id));
        }
      });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final mq = MediaQuery.of(context);
    final query = _search.text;
    // Multi choice keeps what is ticked in view while searching.
    final visible = filterPickerGroups(
      widget.groups,
      query,
      keep: widget.multi ? _selected : const {},
      keepGroups: widget.multi ? _groups : const {},
    );
    final rows = <({PickerGroup group, PickerOption? option})>[
      for (final g in visible) ...[
        (group: g, option: null),
        for (final o in g.options) (group: g, option: o),
      ],
    ];
    final showNone = !widget.multi && widget.allowClear && query.trim().isEmpty;
    final maxHeight = (mq.size.height - mq.viewInsets.bottom) * 0.86;

    final Widget list = rows.isEmpty
        ? Padding(
            padding: const EdgeInsets.all(24),
            child: Text(
              S.noListMatches,
              textAlign: TextAlign.center,
              style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.outline),
            ),
          )
        : ListView.builder(
            padding: const EdgeInsets.only(bottom: 8),
            itemCount: rows.length + (showNone ? 1 : 0),
            itemBuilder: (context, i) {
              if (showNone && i == 0) {
                return ListTile(
                  key: const ValueKey('pick-none'),
                  title: Text(
                    S.pickNone,
                    style: TextStyle(color: theme.colorScheme.outline, fontStyle: FontStyle.italic),
                  ),
                  trailing: _selected.isEmpty
                      ? const Icon(Icons.check_rounded, color: AppColors.navy)
                      : null,
                  onTap: () => Navigator.pop(context, const PickResult(null)),
                );
              }
              final row = rows[i - (showNone ? 1 : 0)];
              final option = row.option;
              return option == null ? _heading(theme, row.group) : _option(row.group, option);
            },
          );

    return Padding(
      padding: EdgeInsets.only(bottom: mq.viewInsets.bottom),
      child: SizedBox(
        height: maxHeight,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 12, 8),
              child: Row(
                children: [
                  Expanded(child: Text(widget.title, style: theme.textTheme.titleLarge)),
                  if (widget.multi && _anything)
                    TextButton(
                      onPressed: () => setState(() {
                        _selected.clear();
                        _groups.clear();
                      }),
                      child: const Text(S.clearAll),
                    ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
              child: PickerSearchField(
                controller: _search,
                hint: S.searchIn(widget.title),
                onChanged: () => setState(() {}),
              ),
            ),
            const Divider(height: 1),
            Expanded(child: list),
            if (widget.multi)
              SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                  child: FilledButton(
                    onPressed: () => Navigator.pop(
                      context,
                      GroupedSelection(groups: {..._groups}, options: {..._selected}),
                    ),
                    child: const Text(S.done),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// A heading row: a section header (single choice, or the section without
  /// a heading), or a tickable "All of …" row (multi choice).
  Widget _heading(ThemeData theme, PickerGroup g) {
    final key = ValueKey('pick-group-${g.id ?? 'other'}');
    final style = theme.textTheme.titleSmall?.copyWith(
      color: AppColors.navy,
      fontWeight: FontWeight.w700,
    );
    const tint = Color(0xFFEEF3FB);
    final id = g.id;
    if (widget.multi && id != null) {
      return Material(
        color: tint,
        child: CheckboxListTile(
          key: key,
          dense: true,
          controlAffinity: ListTileControlAffinity.leading,
          value: _groups.contains(id),
          title: Text(S.allOfHeading(g.label), style: style),
          onChanged: (v) => _toggleGroup(id, v == true),
        ),
      );
    }
    return Semantics(
      header: true,
      child: Container(
        key: key,
        color: tint,
        padding: const EdgeInsets.fromLTRB(20, 12, 16, 10),
        child: Text(g.label, style: style),
      ),
    );
  }

  Widget _option(PickerGroup g, PickerOption o) {
    final key = ValueKey('pick-${o.id}');
    if (widget.multi) {
      // Under a ticked heading every option is included: ticked, not editable.
      final included = g.id != null && _groups.contains(g.id);
      return CheckboxListTile(
        key: key,
        dense: true,
        controlAffinity: ListTileControlAffinity.leading,
        contentPadding: const EdgeInsets.only(left: 32, right: 16),
        value: included || _selected.contains(o.id),
        title: Text(o.label),
        onChanged: included
            ? null
            : (v) => setState(() {
                  v == true ? _selected.add(o.id) : _selected.remove(o.id);
                }),
      );
    }
    final on = _selected.contains(o.id);
    return ListTile(
      key: key,
      contentPadding: const EdgeInsets.only(left: 32, right: 16),
      title: Text(o.label, style: on ? const TextStyle(fontWeight: FontWeight.w700) : null),
      trailing: on ? const Icon(Icons.check_rounded, color: AppColors.navy) : null,
      onTap: () => Navigator.pop(context, PickResult(o.id)),
    );
  }
}

// ====================================================================== fields

/// A single-choice field over grouped options: shows "Heading › Option" and
/// opens [showGroupedSinglePickerSheet]. [validator] is always called with
/// the current [value].
class GroupedSelectField extends StatelessWidget {
  const GroupedSelectField({
    super.key,
    required this.label,
    required this.groups,
    required this.value,
    required this.onChanged,
    this.icon,
    this.helperText,
    this.validator,
    this.allowClear = true,
    this.enabled = true,
  });

  final String label;
  final List<PickerGroup> groups;
  final int? value;
  final ValueChanged<int?> onChanged;
  final IconData? icon;
  final String? helperText;
  final FormFieldValidator<int>? validator;

  /// Offer "None" to clear the value.
  final bool allowClear;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final selectedLabel = groupedOptionLabel(groups, value);
    // A stale id (a switched-off row) reads as empty, like MasterSelectField.
    final safeValue = selectedLabel == null ? null : value;
    final shown = selectedLabel ?? (allowClear ? '—' : '');

    return FormField<int>(
      initialValue: safeValue,
      validator: validator == null ? null : (_) => validator!(safeValue),
      builder: (field) => InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: !enabled
            ? null
            : () async {
                final picked = await showGroupedSinglePickerSheet(
                  field.context,
                  title: label,
                  groups: groups,
                  selected: safeValue,
                  allowClear: allowClear,
                );
                if (picked == null) return;
                if (field.mounted) field.didChange(picked.id);
                onChanged(picked.id);
              },
        child: InputDecorator(
          isEmpty: shown.isEmpty,
          decoration: InputDecoration(
            labelText: label,
            prefixIcon: icon == null ? null : Icon(icon),
            helperText: helperText,
            helperMaxLines: 2,
            errorText: field.errorText,
            enabled: enabled,
            suffixIcon: const Icon(Icons.arrow_drop_down_rounded),
          ),
          // "Finance, Banking & Accounting › Chartered Accountant (CA)" takes
          // two lines on a narrow phone.
          child: Text(shown, maxLines: 2, overflow: TextOverflow.ellipsis),
        ),
      ),
    );
  }
}

/// One removable chip of a [PickerChipsField].
class PickerChip {
  const PickerChip({required this.key, required this.label, required this.onDeleted});

  /// Unique on the field; the chip is keyed `chip-<key>`.
  final String key;
  final String label;
  final VoidCallback onDeleted;
}

/// A tappable field that shows a multi choice as removable chips ("IT &
/// Software (all)", "Doctor / Physician"), or [hint] when nothing is chosen.
/// The caller opens the picker from [onTap].
class PickerChipsField extends StatelessWidget {
  const PickerChipsField({
    super.key,
    required this.chips,
    required this.onTap,
    this.hint = '',
    this.icon = Icons.auto_awesome_rounded,
  });

  final List<PickerChip> chips;
  final VoidCallback? onTap;
  final String hint;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: InputDecorator(
        decoration: InputDecoration(
          prefixIcon: Icon(icon),
          suffixIcon: const Icon(Icons.arrow_drop_down_rounded),
        ),
        child: chips.isEmpty
            ? Text(hint, style: TextStyle(color: theme.colorScheme.outline))
            : Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final c in chips)
                    InputChip(
                      key: ValueKey('chip-${c.key}'),
                      label: Text(c.label, maxLines: 1, overflow: TextOverflow.ellipsis),
                      onDeleted: c.onDeleted,
                      deleteButtonTooltipMessage: S.remove,
                      visualDensity: VisualDensity.compact,
                      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                ],
              ),
      ),
    );
  }
}
