declare module "pg/lib/client.js" {
  const PgClient: typeof import("pg").Client;

  export default PgClient;
}
