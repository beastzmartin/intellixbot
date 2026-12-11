/**
 * Repo unit 13 — product announcements on the workspace home
 * (GET /me/announcements, POST /me/announcements/{id}/dismiss). Hidden when
 * there are none or the read fails. Action links open only https URLs.
 */

import React, {useEffect, useRef, useState} from 'react';
import {Linking, StyleSheet, View} from 'react-native';

import {Button} from '../../design/components/Button';
import {Icon} from '../../design/components/Icon';
import {Text} from '../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../design/theme';

import {dismissAnnouncement, loadAnnouncements} from './api';
import type {Announcement} from './schemas';

export function AnnouncementsCard(): React.JSX.Element | null {
  const tokens = useTheme();
  const [items, setItems] = useState<ReadonlyArray<Announcement>>([]);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const ctl = new AbortController();
    void loadAnnouncements(ctl.signal).then(r => {
      if (mounted.current && r.ok) {
        setItems(r.data);
      }
    });
    return () => {
      mounted.current = false;
      ctl.abort();
    };
  }, []);

  if (items.length === 0) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      {items.slice(0, 3).map(a => (
        <View
          key={a.id}
          style={[styles.card, {backgroundColor: tokens.canvas, borderColor: tokens.borderDefault}]}
          accessibilityRole="summary"
        >
          <View style={styles.head}>
            <Icon name="info" size={16} color={tokens.textSecondary} />
            <Text variant="labelSm" color="secondary" style={styles.flex}>
              {a.title}
            </Text>
          </View>
          {a.body != null && (
            <Text variant="caption" color="muted">
              {a.body}
            </Text>
          )}
          <View style={styles.row}>
            {a.actionUrl != null && /^https:\/\//.test(a.actionUrl) && (
              <Button label="Learn more" size="sm" variant="ghost" onPress={() => void Linking.openURL(a.actionUrl ?? '')} />
            )}
            <Button
              label="Dismiss"
              size="sm"
              variant="ghost"
              accessibilityLabel={`Dismiss announcement: ${a.title}`}
              onPress={async () => {
                setItems(prev => prev.filter(x => x.id !== a.id));
                await dismissAnnouncement(a.id);
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {paddingHorizontal: spacing.base, gap: spacing.sm},
  card: {borderRadius: radius.lg, borderWidth: hairlineWidth, padding: spacing.md, gap: spacing.xs},
  head: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  row: {flexDirection: 'row', gap: spacing.xs, paddingTop: 2},
});
