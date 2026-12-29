// Accessibilité des composants de base : ce que TalkBack (Android) ou VoiceOver
// (iOS) annonce. Testing Library interroge l'arbre comme un lecteur d'écran
// (rôle, nom accessible, état).
import { render, screen } from '@testing-library/react-native';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { StyleSheet } from 'react-native';

import { resources } from '@/i18n';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { AppText } from './AppText';
import { Button } from './Button';
import { LiveBusMarker } from './BusMarker';
import { SegmentedControl } from './SegmentedControl';

// Carte native : un marqueur devient une simple vue (ses propriétés restent lisibles).
jest.mock('react-native-maps', () => {
  const { View } = jest.requireActual('react-native');
  return { __esModule: true, default: View, Marker: View };
});

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

describe('AppText', () => {
  it('annonce les titres de section comme des titres (navigation par titres)', async () => {
    await render(
      <ThemeProvider>
        <AppText variant="heading">Arrêts proches</AppText>
        <AppText variant="title">Carte en direct</AppText>
      </ThemeProvider>,
    );
    expect(screen.getByRole('header', { name: 'Arrêts proches' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Carte en direct' })).toBeTruthy();
  });

  it('ne fait pas d’un texte courant un titre, et accepte un autre rôle', async () => {
    await render(
      <ThemeProvider>
        <AppText>Prochain bus</AppText>
        <AppText variant="heading" accessibilityRole="text">
          12
        </AppText>
      </ThemeProvider>,
    );
    expect(screen.queryByRole('header')).toBeNull();
  });
});

describe('Button', () => {
  it('garde son nom pendant le chargement (le lecteur d’écran ne lit pas la roue)', async () => {
    await render(
      <ThemeProvider>
        <Button label="Envoyer" onPress={() => undefined} loading />
      </ThemeProvider>,
    );
    const button = screen.getByRole('button', { name: 'Envoyer' });
    expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  });
});

describe('SegmentedControl', () => {
  it('offre une zone tactile d’au moins 44 points de haut', async () => {
    await render(
      <ThemeProvider>
        <SegmentedControl
          accessibilityLabel="Apparence"
          options={[
            { value: 'light', label: 'Clair' },
            { value: 'dark', label: 'Sombre' },
          ]}
          value="light"
          onChange={() => undefined}
        />
      </ThemeProvider>,
    );
    const option = screen.getByRole('radio', { name: 'Clair' });
    expect(StyleSheet.flatten(option.props.style).minHeight).toBeGreaterThanOrEqual(44);
  });
});

describe('LiveBusMarker', () => {
  it('annonce la ligne du bus en direct (titre lu par Google Maps, libellé pour iOS)', async () => {
    await render(
      <ThemeProvider>
        <LiveBusMarker vehicle={{ latitude: 35.5, longitude: 11.06 }} code="10" color="#0E7490" />
      </ThemeProvider>,
    );
    const marker = screen.getByLabelText('Bus de la ligne 10, en direct');
    expect(marker.props.title).toBe('Bus de la ligne 10, en direct');
  });
});
