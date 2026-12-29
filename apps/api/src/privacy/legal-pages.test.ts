import { RETENTION_RULES } from '@buslive/shared';

import { privacyPage } from './legal-pages';

describe('privacyPage : comptes dont l’adresse email n’est pas confirmée', () => {
  const days = RETENTION_RULES.unverifiedAccountDays;
  const frRow = "<td>Compte dont l'adresse email n'est pas confirmée</td>";
  const arRow = '<td>حساب بريده الإلكتروني غير مؤكَّد</td>';

  it('suppression automatique désactivée (par défaut) : rien n’annonce une suppression', () => {
    const fr = privacyPage('fr', { deleteUnverifiedAccounts: false });
    expect(fr).toContain("Un lien t'est envoyé par email pour confirmer ton adresse.");
    expect(fr).not.toContain('jamais confirmé est supprimé');
    expect(fr).not.toContain(frRow);

    const ar = privacyPage('ar', { deleteUnverifiedAccounts: false });
    expect(ar).toContain('نرسل إلى بريدك رابطًا لتأكيده.');
    expect(ar).not.toContain('الحساب غير المؤكَّد يُحذف');
    expect(ar).not.toContain(arRow);
  });

  it('suppression automatique activée : durée annoncée dans le texte et dans le tableau', () => {
    const fr = privacyPage('fr', { deleteUnverifiedAccounts: true });
    expect(fr).toContain(`un compte jamais confirmé est supprimé après ${days} jours`);
    expect(fr).toContain(`<tr>${frRow}<td>${days} jours</td></tr>`);

    const ar = privacyPage('ar', { deleteUnverifiedAccounts: true });
    expect(ar).toContain(`الحساب غير المؤكَّد يُحذف بعد ${days} يومًا`);
    expect(ar).toContain(`<tr>${arRow}<td>${days} يومًا</td></tr>`);
  });

  it('adresse de contact affichée quand elle est configurée', () => {
    const page = privacyPage('fr', {
      contactEmail: 'contact@buslive.tn',
      deleteUnverifiedAccounts: false,
    });
    expect(page).toContain('mailto:contact@buslive.tn');
  });
});
