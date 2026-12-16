import { SkeletonPage } from "@/components/ui/Skeletons";

/** Route-level loading state for the MoMo worker workspace. */
export default function WorkerWorkspaceLoading() {
  return <SkeletonPage variant="dashboard" />;
}
