import UnifiedLoginClient from "./UnifiedLoginClient";

export const dynamic = "force-dynamic";

/**
 * The sign-in route must render its form on the first paint.
 *
 * Earlier this route wrapped the client component in <Suspense> and handed it the
 * `searchParams` promise, so the client had to suspend until that promise streamed
 * in. When the stream did not settle (a stale build or a dropped chunk request) the
 * page stayed on the fallback skeleton and nobody could sign in. The route is
 * already dynamic, so the query string is read here and passed as plain values:
 * there is no promise to suspend on and the skeleton cannot get stuck.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string; reason?: string }>;
}) {
  const params = await searchParams;

  return <UnifiedLoginClient role={params.role} reason={params.reason} />;
}
