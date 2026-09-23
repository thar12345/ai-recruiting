/** A JSONB function must return exactly one named result; errors never expose values. */
export function slackClientRepositoryValues(createError: () => Error) {
  function fail(): never {
    throw createError();
  }
  function checked<T>(value: unknown, parse: (value: unknown) => T | null): T {
    return parse(value) ?? fail();
  }
  async function call<T>(
    run: () => Promise<unknown>,
    parse: (value: unknown) => T | null,
  ): Promise<T> {
    let rows: unknown;
    try {
      rows = await run();
    } catch {
      return fail();
    }
    if (!Array.isArray(rows) || rows.length !== 1) return fail();
    const row: unknown = rows[0];
    if (
      typeof row !== "object" ||
      row === null ||
      Array.isArray(row) ||
      Object.keys(row).length !== 1 ||
      !("result" in row)
    )
      return fail();
    return checked(row.result, parse);
  }
  return { fail, checked, call };
}
