export interface SendingDayControlRecoveryStore {
  listSendingDayControlRecovery(
    providerCampaignId: string | null,
    limit: number,
  ): Promise<readonly string[]>;
  loadSendingDayControlRecovery(requestId: string): Promise<unknown>;
}

export function createSendingDayControlRecoveryRepository(
  execute: (
    query: TemplateStringsArray,
    ...values: readonly unknown[]
  ) => Promise<unknown>,
): SendingDayControlRecoveryStore {
  const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      value,
    );
  return Object.freeze({
    async listSendingDayControlRecovery(providerCampaignId, limit) {
      if (
        (providerCampaignId !== null && !uuid(providerCampaignId)) ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100
      )
        throw new Error("sending_day_recovery_invalid_input");
      const rows = await execute`select request_id::text as "requestId"
        from private.list_sending_day_control_recovery(${providerCampaignId}::uuid,${limit}::integer)`;
      if (
        !Array.isArray(rows) ||
        rows.length > limit ||
        rows.some((row) => !uuid(row?.requestId))
      )
        throw new Error("sending_day_recovery_invalid_result");
      return Object.freeze(rows.map((row) => row.requestId as string));
    },
    async loadSendingDayControlRecovery(requestId) {
      if (!uuid(requestId))
        throw new Error("sending_day_recovery_invalid_input");
      const rows =
        await execute`select private.load_sending_day_control_recovery(${requestId}::uuid) as value`;
      if (
        !Array.isArray(rows) ||
        rows.length !== 1 ||
        typeof rows[0]?.value !== "object" ||
        rows[0].value === null
      )
        throw new Error("sending_day_recovery_invalid_result");
      return rows[0].value;
    },
  } satisfies SendingDayControlRecoveryStore);
}
