import type { Database } from "../src/database/database";
import { CompanionHistory } from "../src/finance/companion-history";
import type { Tx } from "../src/finance/service";

describe("Companion conversation retention", () => {
  const now = new Date("2026-12-16T00:00:00.000Z");

  beforeEach(() => jest.useFakeTimers().setSystemTime(now));
  afterEach(() => jest.useRealTimers());

  it("expires conversations 30 days after creation", async () => {
    const create = jest.fn().mockResolvedValue({ id: "conversation" });
    const tx = {
      companionConversation: { count: jest.fn().mockResolvedValue(0), create },
    } as unknown as Tx;
    const history = new CompanionHistory({} as Database);

    await history.create(tx, "owner");

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "owner",
          expiresAt: new Date("2027-01-15T00:00:00.000Z"),
        }),
      }),
    );
  });

  it("runs cleanup at startup and retries idempotently after a failure", async () => {
    const deleteMany = jest
      .fn()
      .mockRejectedValueOnce(new Error("Transient database failure"))
      .mockResolvedValue({ count: 0 });
    const db = { companionConversation: { deleteMany } } as unknown as Database;
    const first = new CompanionHistory(db);
    first.onModuleInit();
    try {
      expect(deleteMany).toHaveBeenCalledWith({
        where: { expiresAt: { lte: now } },
      });
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(deleteMany).toHaveBeenCalledTimes(2);
    } finally {
      first.onModuleDestroy();
    }
    const restarted = new CompanionHistory(db);
    restarted.onModuleInit();
    try {
      expect(deleteMany).toHaveBeenLastCalledWith({
        where: { expiresAt: { lte: new Date("2026-12-16T01:00:00.000Z") } },
      });
      expect(deleteMany).toHaveBeenCalledTimes(3);
    } finally {
      restarted.onModuleDestroy();
    }
  });
});
