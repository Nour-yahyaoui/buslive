import { arabicCount, EMAIL_VERIFICATION_RULES, type Locale } from '@buslive/shared';

import type { EmailMessage } from '../email/email-sender';
import { escapeHtml, pageLayout } from '../privacy/legal-pages';

/**
 * Textes de la confirmation d'adresse email (fr/ar) : l'email envoyé et la page
 * affichée à l'ouverture du lien. ⚠️ Textes arabes à faire relire.
 */

const R = EMAIL_VERIFICATION_RULES;

const arabicDays = (n: number) =>
  arabicCount(n, { one: 'يوم واحد', two: 'يومين', few: 'أيام', many: 'يومًا' });

interface EmailInput {
  displayName: string;
  /** Lien de confirmation (adresse publique + jeton). */
  link: string;
  /** Rappel (après 3 jours) plutôt que premier email. */
  reminder: boolean;
  /** Suppression automatique activée (DELETE_UNVERIFIED_ACCOUNTS) : elle est annoncée. */
  deletion: boolean;
}

/** Contenu de l'email de confirmation, dans la langue du compte. */
export function verificationEmail(
  locale: Locale,
  { displayName, link, reminder, deletion }: EmailInput,
): Omit<EmailMessage, 'to'> {
  const ar = locale === 'ar';
  const paragraphs = ar
    ? [
        `مرحبًا ${displayName}،`,
        reminder
          ? `بريدك الإلكتروني غير مؤكَّد بعد. افتح هذا الرابط لتأكيده (صالح لمدة ${arabicDays(R.linkValidityDays)}):`
          : `أكّد بريدك الإلكتروني بفتح هذا الرابط (صالح لمدة ${arabicDays(R.linkValidityDays)}):`,
        link,
        deletion
          ? `ما دام بريدك غير مؤكَّد، تُحتسب بلاغاتك بوزن أقلّ. دون تأكيد، يُحذف حسابك بعد ${arabicDays(R.deleteAfterDays)} من إنشائه.`
          : 'ما دام بريدك غير مؤكَّد، تُحتسب بلاغاتك بوزن أقلّ.',
        deletion
          ? 'لم تُنشئ حسابًا في BusLive؟ تجاهل هذه الرسالة: سيُحذف الحساب تلقائيًا.'
          : 'لم تُنشئ حسابًا في BusLive؟ تجاهل هذه الرسالة.',
      ]
    : [
        `Bonjour ${displayName},`,
        reminder
          ? `Ton adresse email n’est pas encore confirmée. Ouvre ce lien pour la confirmer (valable ${R.linkValidityDays} jours) :`
          : `Confirme ton adresse email en ouvrant ce lien (valable ${R.linkValidityDays} jours) :`,
        link,
        deletion
          ? `Tant qu’elle n’est pas confirmée, tes signalements comptent moins. Sans confirmation, ton compte sera supprimé ${R.deleteAfterDays} jours après sa création.`
          : 'Tant qu’elle n’est pas confirmée, tes signalements comptent moins.',
        deletion
          ? 'Tu n’as pas créé de compte BusLive ? Ignore cet email : le compte sera supprimé automatiquement.'
          : 'Tu n’as pas créé de compte BusLive ? Ignore cet email.',
      ];
  const subject = ar
    ? `${reminder ? 'تذكير: ' : ''}أكّد بريدك الإلكتروني – BusLive`
    : `${reminder ? 'Rappel : c' : 'C'}onfirme ton adresse email – BusLive`;

  const html = paragraphs
    .map((paragraph) =>
      paragraph === link
        ? `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`
        : `<p>${escapeHtml(paragraph)}</p>`,
    )
    .join('\n');
  return {
    subject,
    text: paragraphs.join('\n\n'),
    html: `<!doctype html>
<html lang="${locale}" dir="${ar ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family: system-ui, sans-serif; line-height: 1.6;">
${html}
</body>
</html>`,
  };
}

/** Page affichée à l'ouverture du lien : adresse confirmée, ou lien plus valable. */
export function verificationPage(locale: Locale, outcome: 'VERIFIED' | 'INVALID'): string {
  const texts =
    locale === 'ar'
      ? outcome === 'VERIFIED'
        ? {
            title: 'تمّ تأكيد بريدك',
            body: 'شكرًا! تمّ تأكيد بريدك الإلكتروني. يمكنك العودة إلى تطبيق BusLive.',
          }
        : {
            title: 'الرابط لم يعد صالحًا',
            body: 'رابط التأكيد هذا منتهٍ أو سبق استعماله. إذا كان بريدك مؤكَّدًا، فلا شيء عليك فعله. وإلا، اطلب رابطًا جديدًا من التطبيق: حسابي ← إعادة إرسال الرسالة.',
          }
      : outcome === 'VERIFIED'
        ? {
            title: 'Adresse confirmée',
            body: 'Merci ! Ton adresse email est confirmée. Tu peux revenir dans l’app BusLive.',
          }
        : {
            title: 'Lien expiré ou déjà utilisé',
            body: 'Ce lien de confirmation n’est plus valable. Si ton adresse est déjà confirmée, tu n’as rien à faire. Sinon, demande un nouveau lien dans l’app : Profil → Renvoyer l’email.',
          };
  return pageLayout(locale, texts.title, `<h1>${texts.title}</h1>\n<p>${texts.body}</p>`, {
    languageLinks: false,
  });
}
