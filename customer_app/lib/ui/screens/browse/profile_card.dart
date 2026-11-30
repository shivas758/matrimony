import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../models/profile.dart';
import '../../../services/api_client.dart';
import '../../strings.dart';
import '../../theme.dart';
import '../../widgets/common.dart';

/// One row of the Browse list: photo on the left, then name, age (DOB) and
/// height, community · subcaste, education, profession, and an "Interested"
/// chip once I have marked it (SPEC §9.11 Gandharva 3). Only public fields —
/// list rows never carry the on-request block. A detail the family switched
/// off (SPEC §9.18 D) arrives null: its line is simply left out (a hidden
/// name comes as "Profile 1042"), and a lock line says some are hidden.
class ProfileCard extends StatelessWidget {
  const ProfileCard({
    super.key,
    required this.profile,
    required this.onTap,
    this.interested = false,
  });

  final Profile profile;
  final VoidCallback onTap;
  final bool interested;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final api = context.read<ApiClient>();
    final p = profile;
    final ageHeight = [
      if (p.ageDobLine != null) p.ageDobLine!,
      if (p.heightShort != null) p.heightShort!,
    ].join(' · ');
    // Up to three lines; one that is missing or hidden leaves no empty row.
    // The profession ("Heading › Profession", SPEC §9.25 B) comes last and
    // may take the card's spare room ([_JobLine]).
    final facts = <(IconData, String)>[
      if (p.communityLine != null) (Icons.groups_rounded, p.communityLine!),
      if (p.education != null) (Icons.school_outlined, p.education!.name),
    ];
    final job = p.profession?.label;
    final showLock = p.hasMaskedFields && facts.length + (job == null ? 0 : 1) < 3;
    const lock = _Line(icon: Icons.lock_outline_rounded, text: S.someDetailsHiddenShort, muted: true);

    return Card(
      child: InkWell(
        onTap: onTap,
        child: SizedBox(
          height: 168,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                width: 124,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    AuthedPhoto(
                      url: p.primaryPhotoUrl,
                      api: api,
                      placeholderInitials: initialsOf(p.initialsSource ?? ''),
                    ),
                    if (p.isNri)
                      const Positioned(
                        top: 8,
                        left: 8,
                        child: StatusChip(
                          label: S.nri,
                          color: Color(0xFF00695C),
                          icon: Icons.flight_takeoff_rounded,
                          solid: true,
                        ),
                      ),
                  ],
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 12, 12, 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Text(
                              p.displayName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: AppColors.wine,
                              ),
                            ),
                          ),
                          if (interested) ...[
                            const SizedBox(width: 6),
                            const StatusChip(
                              label: S.interestedChip,
                              color: AppColors.goldDark,
                              icon: Icons.favorite_rounded,
                            ),
                          ],
                        ],
                      ),
                      if (ageHeight.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          ageHeight,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: AppColors.goldDark,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                      const SizedBox(height: 4),
                      for (final (i, fact) in facts.indexed) ...[
                        const SizedBox(height: 4),
                        _Line(icon: fact.$1, text: fact.$2, bold: i == 0 && p.communityLine != null),
                      ],
                      if (job != null)
                        Expanded(child: _JobLine(text: job, after: [if (showLock) lock]))
                      else ...[
                        if (showLock) ...[const SizedBox(height: 4), lock],
                        const Spacer(),
                      ],
                      // Public location: NRI country / work country (SPEC §9.8).
                      if (p.placeLine != null)
                        _Line(icon: Icons.place_outlined, text: p.placeLine!, muted: true),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The job line — "Heading › Profession" (SPEC §9.25 B) — and the lines
/// after it, in the room a card of fixed height has left (it sits in an
/// [Expanded]): the label wraps onto a second line only when that line fits,
/// else it keeps to one line ending in "…". So a long label reads in full
/// where there is space, and the card never overflows because of it (an
/// "Interested" chip or larger text leave less room).
class _JobLine extends StatelessWidget {
  const _JobLine({required this.text, this.after = const []});

  final String text;

  /// Lines below it (the lock line, the package), 4 dp apart.
  final List<_Line> after;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (context, constraints) {
          final line = _Line.heightOf(context);
          final rest = after.length * (4 + line);
          final lines = constraints.maxHeight >= 4 + 2 * line + rest ? 2 : 1;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SizedBox(height: 4),
              _Line(icon: Icons.work_outline_rounded, text: text, maxLines: lines),
              for (final l in after) ...[const SizedBox(height: 4), l],
            ],
          );
        },
      );
}

class _Line extends StatelessWidget {
  const _Line({required this.icon, required this.text, this.bold = false, this.muted = false, this.maxLines = 1});

  final IconData icon;
  final String text;
  final bool bold;
  final bool muted;
  final int maxLines;

  static const double _iconSize = 15;

  static TextStyle? _style(ThemeData theme, {bool bold = false, bool muted = false}) =>
      theme.textTheme.bodySmall?.copyWith(
        fontSize: 13,
        fontWeight: bold ? FontWeight.w600 : FontWeight.w500,
        color: muted ? theme.colorScheme.outline : AppColors.ink,
      );

  /// The height of one line here, at the current text size.
  static double heightOf(BuildContext context) {
    final painter = TextPainter(
      text: TextSpan(text: 'Ag', style: _style(Theme.of(context))),
      textDirection: Directionality.of(context),
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    )..layout();
    final height = painter.height;
    painter.dispose();
    return height > _iconSize ? height : _iconSize;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      // A wrapped line keeps its icon beside the first row of text.
      crossAxisAlignment: maxLines > 1 ? CrossAxisAlignment.start : CrossAxisAlignment.center,
      children: [
        Icon(icon, size: _iconSize, color: AppColors.goldDark),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            text,
            maxLines: maxLines,
            overflow: TextOverflow.ellipsis,
            style: _style(theme, bold: bold, muted: muted),
          ),
        ),
      ],
    );
  }
}

/// A guest-mode teaser card (SPEC §9.12): ONLY photo, age, job, caste and
/// package, with a lock — no name. Tapping it opens Get started. A hidden
/// community, job or package (SPEC §9.18 D) is not sent: its line is left out.
class GuestProfileCard extends StatelessWidget {
  const GuestProfileCard({super.key, required this.profile, required this.onTap});

  final Profile profile;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final api = context.read<ApiClient>();
    final p = profile;
    final title = [
      p.gender.isEmpty ? null : p.genderLabel,
      if (p.age != null) '${p.age} ${S.yearsShort}',
    ].whereType<String>().join(' · ');

    return Card(
      child: InkWell(
        onTap: onTap,
        child: SizedBox(
          height: 150,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                width: 116,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    AuthedPhoto(url: p.primaryPhotoUrl, api: api),
                    const Positioned(
                      top: 8,
                      left: 8,
                      child: StatusChip(
                        label: S.lockedProfile,
                        color: AppColors.wine,
                        icon: Icons.lock_rounded,
                        solid: true,
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 12, 12, 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              title.isEmpty ? '—' : title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: theme.textTheme.titleMedium?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: AppColors.wine,
                              ),
                            ),
                          ),
                          const Icon(Icons.lock_outline_rounded, size: 18, color: AppColors.goldDark),
                        ],
                      ),
                      const SizedBox(height: 6),
                      if (p.communityLine != null) ...[
                        const SizedBox(height: 4),
                        _Line(icon: Icons.groups_rounded, text: p.communityLine!, bold: true),
                      ],
                      // A profession ("Heading › Profession") may wrap into the
                      // card's spare room; an occupation type is short.
                      if (p.profession != null)
                        Expanded(
                          child: _JobLine(
                            text: p.jobLabel!,
                            after: [
                              if ((p.incomeText ?? '').isNotEmpty)
                                _Line(icon: Icons.payments_outlined, text: p.incomeText!),
                            ],
                          ),
                        )
                      else ...[
                        if (p.jobLabel != null) ...[
                          const SizedBox(height: 4),
                          _Line(icon: Icons.work_outline_rounded, text: p.jobLabel!),
                        ],
                        if ((p.incomeText ?? '').isNotEmpty) ...[
                          const SizedBox(height: 4),
                          _Line(icon: Icons.payments_outlined, text: p.incomeText!),
                        ],
                      ],
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
