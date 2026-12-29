import { EMAIL_VERIFICATION_RULES, type UserProfile } from '@buslive/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';

import { ApiError } from '@/api/errors';
import { fetchProfile, resendVerificationEmail } from '@/api/me';
import { session } from '@/auth/session';
import { spacing } from '@/theme/tokens';

import { AppText } from './AppText';
import { Button } from './Button';
import { Card } from './Card';

/**
 * Profil → adresse email pas encore confirmée : pourquoi la confirmer, renvoyer
 * le lien, et relire le profil une fois le lien ouvert (sinon l'encart
 * resterait affiché jusqu'au prochain rafraîchissement de la session).
 */
export function EmailVerificationCard({ user }: { user: UserProfile }) {
  const { t } = useTranslation();
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const check = useMutation({
    mutationFn: fetchProfile,
    onSuccess: async (profile) => {
      // Adresse confirmée : le profil mis à jour fait disparaître l'encart.
      await session.updateProfile(profile);
      if (!profile.emailVerified) setMessage({ text: t('verification.notYet'), error: true });
    },
    onError: () => setMessage({ text: t('common.networkError'), error: true }),
  });

  const resend = useMutation({
    mutationFn: resendVerificationEmail,
    onSuccess: () => setMessage({ text: t('verification.sent'), error: false }),
    onError: (error) => {
      // 409 : l'adresse a été confirmée entre-temps (lien ouvert sur un autre appareil).
      if (error instanceof ApiError && error.status === 409) {
        check.mutate();
        return;
      }
      setMessage({
        text:
          error instanceof ApiError && error.status === 429
            ? t('verification.tooMany')
            : t('verification.error'),
        error: true,
      });
    },
  });

  return (
    <Card style={styles.card}>
      <AppText variant="heading">{t('verification.title')}</AppText>
      <AppText color="textMuted">{t('verification.message', { email: user.email })}</AppText>
      {/* Annoncée seulement si le serveur supprime vraiment (DELETE_UNVERIFIED_ACCOUNTS). */}
      {user.deletedIfUnverified ? (
        <AppText color="textMuted">
          {t('verification.deletion', { days: EMAIL_VERIFICATION_RULES.deleteAfterDays })}
        </AppText>
      ) : null}
      {message ? (
        <AppText
          variant="caption"
          color={message.error ? 'notCame' : 'live'}
          accessibilityLiveRegion="polite"
        >
          {message.text}
        </AppText>
      ) : null}
      <Button
        label={t('verification.resend')}
        loading={resend.isPending}
        onPress={() => resend.mutate()}
      />
      <Button
        label={t('verification.check')}
        variant="secondary"
        loading={check.isPending}
        onPress={() => check.mutate()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.md },
});
