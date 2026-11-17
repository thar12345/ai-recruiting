import {
  createCompanyLookupHandler,
  productionCompanyLookupDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Above the 20-second provider deadline, so a slow call still answers. */
export const maxDuration = 25;

const handle = createCompanyLookupHandler(productionCompanyLookupDependencies);

export function POST(request: Request): Promise<Response> {
  return handle(request);
}
