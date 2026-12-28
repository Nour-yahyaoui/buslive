import { minutesUntil, type NearbyStop } from '@buslive/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { fetchStopDepartures, queryKeys } from '@/api/network';
import { favoriteStopOf } from '@/favorites/favorites';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useNow } from '@/hooks/useNow';
import { useServiceClock } from '@/hooks/useServiceClock';
import { currentLocale } from '@/i18n';
import { localizedName } from '@/i18n/localized';
import { isFresh } from '@/live/useLineVehicles';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

import { AppText } from './AppText';
import { FavoriteButton } from './FavoriteButton';
import { IconButton } from './IconButton';
import { LiveArrivalRow } from './LiveArrivalRow';
import { PassageRow } from './PassageRow';
import { ReportCard } from './ReportCard';

/** Nombre de passages affichés dans le panneau. */
const VISIBLE_PASSAGES = 6;
/** Nombre de signalements affichés dans le panneau. */
const VISIBLE_REPORTS = 3;

/**
 * Panneau d'un arrêt sélectionné sur la carte : ses prochains passages (en
 * premier), puis ses signalements, repliés par défaut. Avec l'étoile « favori »
 * et la cloche « créer une alerte ».
 */
export function StopPassagesPanel({ stop, onClose }: { stop: NearbyStop; onClose: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const locale = currentLocale();
  const clock = useServiceClock();
  const online = useIsOnline();
  const now = useNow();
  const { data, error, isPending } = useQuery({
    queryKey: queryKeys.stopDepartures(stop.id),
    queryFn: () => fetchStopDepartures(stop.id),
    // Rechargement toutes les 30 s tant que le panneau est ouvert (bus en direct, heure qui passe).
    refetchInterval: 30_000,
  });

  // Les données peuvent venir du cache (hors ligne) : on retire les passages déjà passés.
  const upcoming = (data?.passages ?? [])
    .filter((passage) => minutesUntil(passage, clock) >= 0)
    .slice(0, VISIBLE_PASSAGES);
  // Le direct n'est affiché qu'en ligne et s'il est récent : jamais de « direct » périmé.
  const liveArrivals = online
    ? (data?.liveArrivals ?? []).filter((arrival) => isFresh(arrival, now))
    : [];
  // Signalements encore valables (les données peuvent venir du cache).
  const reports = (data?.reports ?? [])
    .filter((report) => Date.parse(report.expiresAt) > now)
    .slice(0, VISIBLE_REPORTS);

  // Signalements repliés par défaut. On retient l'arrêt déplié (et non un simple
  // booléen) : en passant à un autre arrêt, ses signalements sont de nouveau repliés.
  const [reportsOpenFor, setReportsOpenFor] = useState<string | null>(null);
  const reportsOpen = reportsOpenFor === stop.id;
  const noDepartures = upcoming.length === 0 && liveArrivals.length === 0;

  return (
    <View style={styles.container}>
      {/* En-tête hors du défilement : le bouton « Fermer » reste toujours visible. */}
      <View style={styles.header}>
        <View style={styles.title}>
          <AppText variant="heading" numberOfLines={1}>
            {localizedName(stop, locale)}
          </AppText>
          <AppText variant="caption" color="textMuted">
            {t('stop.nextDepartures')}
          </AppText>
        </View>
        <FavoriteButton target={{ kind: 'stops', id: stop.id, stop: favoriteStopOf(stop) }} />
        <IconButton
          icon="notifications-outline"
          accessibilityLabel={t('stopActions.createAlert')}
          onPress={() => router.push({ pathname: '/alerts/edit', params: { stopId: stop.id } })}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('stop.close')}
          onPress={onClose}
          hitSlop={12}
        >
          <Ionicons name="close" size={24} color={colors.text} />
        </Pressable>
      </View>

      {isPending && !data ? (
        <ActivityIndicator color={colors.text} accessibilityLabel={t('common.loading')} />
      ) : error && !data ? (
        <AppText color="notCame">{t('stop.departuresError')}</AppText>
      ) : (
        // Le panneau a une hauteur maximale (écran Carte) : le contenu défile à
        // l'intérieur. Le panneau est SOUS la carte (pas par-dessus) : ce
        // défilement ne gêne pas les gestes de la carte.
        <ScrollView style={styles.content} contentContainerStyle={styles.contentInner}>
          {/* Les départs d'abord : c'est ce qu'on vient chercher. */}
          {liveArrivals.map((arrival) => (
            <LiveArrivalRow key={arrival.vehicleId} arrival={arrival} locale={locale} />
          ))}
          {upcoming.map((passage) => (
            <PassageRow
              key={`${passage.direction.id}-${passage.serviceDate}-${passage.passingMinutes}`}
              passage={passage}
              clock={clock}
              locale={locale}
            />
          ))}
          {noDepartures ? <AppText color="textMuted">{t('stop.noDepartures')}</AppText> : null}

          {reports.length > 0 ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: reportsOpen }}
                onPress={() => setReportsOpenFor(reportsOpen ? null : stop.id)}
                style={[styles.reportsToggle, { borderTopColor: colors.border }]}
              >
                <Ionicons name="warning-outline" size={20} color={colors.delay} />
                <AppText weight="semiBold" style={styles.reportsLabel}>
                  {t('stop.reports', { count: reports.length })}
                </AppText>
                <Ionicons
                  name={reportsOpen ? 'chevron-up' : 'chevron-down'}
                  size={20}
                  color={colors.text}
                />
              </Pressable>
              {reportsOpen
                ? reports.map((report) => (
                    <ReportCard key={report.id} report={report} locale={locale} />
                  ))
                : null}
            </>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // flexShrink : le panneau peut rétrécir sous la hauteur maximale de son parent
  // (sinon il déborde et le bas est coupé, sans défilement possible).
  container: { gap: spacing.sm, flexShrink: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { flex: 1 },
  content: { flexShrink: 1 },
  contentInner: { gap: spacing.sm },
  reportsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44, // zone tactile minimale recommandée
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  reportsLabel: { flex: 1 },
});
