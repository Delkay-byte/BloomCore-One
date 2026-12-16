import { SkeletonPage } from "@/components/ui/Skeletons";

/** Route-level loading state for the business administration workspace. */
export default function AdminWorkspaceLoading() {
  return <SkeletonPage variant="table" />;
}
