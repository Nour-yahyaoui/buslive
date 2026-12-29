import type { LiveVehicle } from '@buslive/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Marker } from 'react-native-maps';

import { useTheme } from '@/theme/ThemeProvider';

import { badgeTextColor } from './LineBadge';

/** Bus en direct sur la carte : pastille à la couleur de la ligne, bordée de vert « en direct ». */
export function BusMarker({ color }: { color: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.marker, { backgroundColor: color, borderColor: colors.live }]}>
      <Ionicons name="bus" size={18} color={badgeTextColor(color)} />
    </View>
  );
}

/**
 * Marqueur d'un bus en direct, nommé pour le lecteur d'écran : Google Maps
 * (Android) lit le titre du marqueur, iOS son libellé d'accessibilité.
 */
export function LiveBusMarker({
  vehicle,
  code,
  color,
}: {
  vehicle: Pick<LiveVehicle, 'latitude' | 'longitude'>;
  code: string;
  color: string;
}) {
  const { t } = useTranslation();
  const label = t('map.liveBus', { code });
  return (
    <Marker
      coordinate={{ latitude: vehicle.latitude, longitude: vehicle.longitude }}
      anchor={{ x: 0.5, y: 0.5 }}
      title={label}
      accessibilityLabel={label}
      // Marqueur personnalisé figé : évite de le redessiner en continu (performances Android).
      tracksViewChanges={false}
    >
      <BusMarker color={color} />
    </Marker>
  );
}

const styles = StyleSheet.create({
  marker: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
