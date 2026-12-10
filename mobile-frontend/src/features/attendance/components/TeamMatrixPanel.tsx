import React from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {formatMinutes} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {attendanceStatusSemantic, type AttendanceCalendarMatrixResponse} from '../api';

const SHORT_CELL: Record<string, string> = {
  PRESENT: 'P',
  LATE: 'L',
  ABSENT: 'A',
  HALF_DAY: 'HD',
  ON_LEAVE: 'LV',
  HOLIDAY: 'H',
  WEEKLY_OFF: 'WO',
  WFH: 'WF',
  REMOTE: 'RM',
  FIELD: 'FD',
  ON_DUTY: 'OD',
  MISSING_PUNCH: 'MP',
  PENDING_VERIFICATION: 'PV',
  PENDING_CORRECTION: 'PC',
  UPCOMING_SHIFT: '•',
  NOT_CHECKED_IN: '…',
  NOT_SCHEDULED: '—',
};

interface Props {
  matrix: AttendanceCalendarMatrixResponse | null;
  loading: boolean;
  monthLabel: string;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPageChange: (page: number) => void;
  onInspectCell: (employeeId: string, dateKey: string) => void;
}

export function TeamMatrixPanel({
  matrix,
  loading,
  monthLabel,
  onPrevMonth,
  onNextMonth,
  onPageChange,
  onInspectCell,
}: Props): React.JSX.Element {
  const tokens = useTheme();

  const cellBg = (status: string, isFuture: boolean): string => {
    if (isFuture) {
      return tokens.surfaceElevated;
    }
    const sem = attendanceStatusSemantic(status);
    switch (sem) {
      case 'success':
        return tokens.semanticSuccessSurface;
      case 'warning':
        return tokens.semanticWarningSurface;
      case 'danger':
        return tokens.semanticDangerSurface;
      case 'info':
        return tokens.semanticInfoSurface;
      default:
        return tokens.surfaceElevated;
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.navRow}>
        <Button label="Previous" icon="chevron-left" variant="ghost" size="sm" accessibilityLabel="Previous month" onPress={onPrevMonth} />
        <Text variant="labelMd">{monthLabel}</Text>
        <Button label="Next" icon="chevron-right" variant="ghost" size="sm" accessibilityLabel="Next month" onPress={onNextMonth} />
      </View>

      {loading && matrix == null ? (
        <Panel>
          <SkeletonList rows={4} />
        </Panel>
      ) : matrix == null || matrix.rows.length === 0 ? (
        <Panel>
          <Text variant="caption" color="muted">
            No scoped employees in matrix view.
          </Text>
        </Panel>
      ) : (
        <Panel title={`Team Matrix (${matrix.pagination.total} scoped)`}>
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View>
              {/* Header Row */}
              <View style={[styles.row, {borderBottomColor: tokens.hairline}]}>
                <View style={styles.empCol}>
                  <Text variant="labelSm">Employee</Text>
                </View>
                {matrix.range.dateKeys.map(dk => (
                  <View key={dk} style={styles.dayCol}>
                    <Text variant="caption" color="muted">
                      {dk.slice(8)}
                    </Text>
                  </View>
                ))}
                <View style={styles.sumCol}>
                  <Text variant="labelSm">Pay</Text>
                </View>
              </View>

              {/* Employee Rows */}
              {matrix.rows.map(row => (
                <View key={row.employee.id} style={[styles.row, {borderBottomColor: tokens.hairline}]}>
                  <View style={styles.empCol}>
                    <Text variant="labelSm" numberOfLines={1}>
                      {row.employee.fullName}
                    </Text>
                    <Text variant="caption" color="muted" numberOfLines={1}>
                      P {row.summary.presentDays} · A {row.summary.absentDays} · {formatMinutes(row.summary.totalActualMinutes)}
                    </Text>
                  </View>
                  {row.cells.map(cell => (
                    <Pressable
                      key={cell.dateKey}
                      onPress={() => onInspectCell(row.employee.id, cell.dateKey)}
                      accessibilityRole="button"
                      accessibilityLabel={`${row.employee.fullName} ${cell.dateKey} ${cell.primaryStatus}`}
                      style={[
                        styles.dayCol,
                        styles.matrixCell,
                        {
                          backgroundColor: cellBg(cell.primaryStatus, cell.isFuture),
                          borderColor: cell.payroll.isLocked ? tokens.textMuted : tokens.borderDefault,
                        },
                      ]}
                    >
                      <Text variant="caption">{SHORT_CELL[cell.primaryStatus] ?? '—'}</Text>
                    </Pressable>
                  ))}
                  <View style={styles.sumCol}>
                    <Text variant="labelSm">{row.summary.payableUnits}d</Text>
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>

          {matrix.pagination.totalPages > 1 && (
            <View style={styles.pageRow}>
              <Button
                label="Prev page"
                size="sm"
                variant="secondary"
                disabled={matrix.pagination.page <= 1}
                onPress={() => onPageChange(matrix.pagination.page - 1)}
              />
              <Text variant="caption" color="muted">
                Page {matrix.pagination.page} / {matrix.pagination.totalPages}
              </Text>
              <Button
                label="Next page"
                size="sm"
                variant="secondary"
                disabled={matrix.pagination.page >= matrix.pagination.totalPages}
                onPress={() => onPageChange(matrix.pagination.page + 1)}
              />
            </View>
          )}
        </Panel>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  navRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: hairlineWidth, paddingVertical: spacing.xs},
  empCol: {width: 150, paddingRight: spacing.sm},
  dayCol: {width: 34, alignItems: 'center', justifyContent: 'center', marginHorizontal: 1},
  matrixCell: {minHeight: sizes.control.sm, borderRadius: radius.sm, borderWidth: hairlineWidth},
  sumCol: {width: 48, alignItems: 'flex-end', paddingLeft: spacing.xs},
  pageRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: spacing.sm},
});
