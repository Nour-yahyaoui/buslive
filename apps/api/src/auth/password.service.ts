import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/**
 * Paramètres argon2id (minimum recommandé par l'OWASP : 19 Mio de mémoire,
 * 2 itérations, 1 fil). Ce sont aussi les valeurs par défaut de @node-rs/argon2 ;
 * on les fixe explicitement pour qu'une mise à jour de la bibliothèque ne les
 * change pas sans qu'on le voie. L'algorithme par défaut est argon2id.
 */
const ARGON2_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

/**
 * Plafond de calculs simultanés. Chaque calcul argon2 réserve 19 Mio et occupe
 * un fil du pool de libuv : sans plafond, une rafale de connexions épuiserait
 * la mémoire et bloquerait les autres tâches (fichiers, DNS…) de l'API.
 */
const MAX_CONCURRENT_HASHES = 4;
/** Au-delà de cette file d'attente, on refuse tout de suite (503) plutôt que d'empiler. */
const MAX_QUEUED_HASHES = 50;

/**
 * Exécute au plus « max » tâches à la fois ; les suivantes attendent leur tour
 * (dans l'ordre d'arrivée), « maxQueue » au plus.
 *
 * Passage de relais : quand une tâche finit et qu'une autre attend, la place
 * est DONNÉE directement à la suivante, sans décrémenter « active ». Si l'on
 * décrémentait puis réveillait la suivante, une tâche arrivée entre-temps
 * pourrait prendre la place libre avant elle, et on dépasserait « max ».
 */
export class ConcurrencyLimiter {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly max: number,
    private readonly maxQueue: number,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve();
    }
    if (this.waiting.length >= this.maxQueue) {
      throw new ServiceUnavailableException('Serveur occupé, réessaie.');
    }
    // « active » n'augmente pas : la place sera transmise par release().
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      next(); // relais : la place passe à la suivante, « active » ne change pas
    } else {
      this.active--;
    }
  }
}

@Injectable()
export class PasswordService {
  private readonly limiter = new ConcurrencyLimiter(MAX_CONCURRENT_HASHES, MAX_QUEUED_HASHES);

  /**
   * Empreinte d'un mot de passe factice, utilisée quand l'email n'existe pas :
   * on fait quand même une vérification argon2 pour que le temps de réponse ne
   * révèle pas si un compte existe. Calculée une fois au démarrage, hors plafond.
   */
  private readonly dummyHash = hash('buslive-mot-de-passe-factice', ARGON2_OPTIONS);

  hash(password: string): Promise<string> {
    return this.limiter.run(() => hash(password, ARGON2_OPTIONS));
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    // Le try/catch est DANS la tâche : seule une erreur d'argon2 donne « false » ;
    // le refus du plafond (503) remonte jusqu'au client.
    return this.limiter.run(async () => {
      try {
        return await verify(passwordHash, password);
      } catch {
        // Empreinte corrompue ou format inconnu : on refuse.
        return false;
      }
    });
  }

  /** Vérification « à blanc » qui prend le même temps qu'une vraie. Renvoie toujours false. */
  async verifyDummy(password: string): Promise<false> {
    await this.verify(await this.dummyHash, password);
    return false;
  }
}
