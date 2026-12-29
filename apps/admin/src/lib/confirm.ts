import type { Role } from '@buslive/shared';

import { formatDateTime, ROLE_LABELS } from './format';

/**
 * Confirmation avant une action lourde : elle ferme des sessions, prévient des
 * passagers ou change ce que voit toute l'app. Boîte native du navigateur :
 * simple, utilisable au clavier et annoncée par les lecteurs d'écran.
 * Les décisions sur les signalements restent en un clic (elles sont nombreuses,
 * et chaque décision est écrite au journal de modération).
 */
export function confirmAction(message: string): boolean {
  return window.confirm(message);
}

/** Textes des confirmations (fonctions pures, testées). */
export const confirmMessages = {
  roleChange(name: string, from: Role, to: Role): string {
    return (
      `Changer le rôle de ${name} : ${ROLE_LABELS[from]} → ${ROLE_LABELS[to]} ?\n` +
      'Toutes ses sessions sont fermées : il faudra se reconnecter.'
    );
  },

  suspend(name: string): string {
    return (
      `Suspendre ${name} ?\n` +
      'Toutes ses sessions sont fermées et le compte ne peut plus se connecter, ' +
      'jusqu’à sa réactivation.'
    );
  },

  cancelRide(from: string, to: string, departureAt: string): string {
    return (
      `Annuler le trajet ${from} → ${to} du ${formatDateTime(departureAt)} ?\n` +
      'Les passagers sont prévenus. L’annulation est définitive.'
    );
  },

  governorate(name: string, open: boolean, lines: number, stops: number): string {
    return open
      ? `Ouvrir ${name} dans l’app ?\n` +
          `Ses ${lines} ligne(s) et ${stops} arrêt(s) deviennent visibles par tous les utilisateurs.`
      : `Fermer ${name} ?\n` +
          'Ses lignes et ses arrêts disparaissent de l’app pour tous les utilisateurs.';
  },

  archiveStation(name: string): string {
    return `Archiver la station ${name} ?\nElle n’apparaîtra plus dans l’app.`;
  },
};
