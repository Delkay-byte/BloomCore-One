import { SkeletonPage } from "@/components/ui/Skeletons";

/** Route-level loading state for the platform administration console. */
export default function PlatformConsoleLoading() {
  return <SkeletonPage variant="table" />;
}
