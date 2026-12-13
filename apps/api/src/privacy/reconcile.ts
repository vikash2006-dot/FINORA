import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { AccountService } from "../users/account.service";
import { Database } from "../database/database";
import { AuthProvider } from "../auth/auth";

@Injectable()
export class DeletionReconciler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeletionReconciler.name);
  private timer?: NodeJS.Timeout;
  private current?: Promise<void>;

  constructor(
    private readonly db: Database,
    private readonly accounts: AccountService,
    private readonly auth: AuthProvider,
  ) {}

  onModuleInit() {
    if (!this.auth.admin) return;
    this.timer = setInterval(() => {
      if (!this.current)
        this.current = this.reconcile()
          .catch(() => {
            this.logger.warn({ event: "deletion_reconciliation_unavailable" });
          })
          .finally(() => {
            this.current = undefined;
          });
    }, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.current;
  }

  private async reconcile() {
    const pending = await this.db.accountDeletionRequest.findMany({
      where: {
        status: "pending",
        requestedAt: { lt: new Date(Date.now() - 60_000) },
      },
      select: {
        id: true,
        user: { select: { id: true, authProviderId: true } },
      },
      orderBy: { requestedAt: "asc" },
      take: 10,
    });
    for (const request of pending) {
      if (!request.user) continue;
      try {
        await this.accounts.finishDeletion(
          request.id,
          request.user.id,
          request.user.authProviderId,
        );
      } catch {
        this.logger.warn({ event: "account_deletion_retry_pending" });
      }
    }
  }
}
