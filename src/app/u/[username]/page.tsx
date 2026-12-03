import { StudioWorkspace } from "@/components/workspace/StudioWorkspace";

export default async function UserProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  return <StudioWorkspace initialInput={decodeURIComponent(username)} />;
}
