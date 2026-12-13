import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import {
  InjectThrottlerStorage,
  ThrottlerException,
  type ThrottlerStorage,
} from "@nestjs/throttler";
import type { Identity } from "../auth/auth";

@Injectable()
export class DeletionThrottle implements CanActivate {
  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
  ) {}

  async canActivate(context: ExecutionContext) {
    const identity = context
      .switchToHttp()
      .getRequest<{ identity?: Identity }>().identity;
    if (!identity) throw new UnauthorizedException();
    const rate = await this.storage.increment(
      `deletion:${identity.subject}`,
      60_000,
      4,
      60_000,
      "deletion",
    );
    if (rate.isBlocked) throw new ThrottlerException();
    return true;
  }
}
