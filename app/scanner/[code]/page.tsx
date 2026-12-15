import { redirect } from "next/navigation";

export default async function LegacyScannerRedirect({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  redirect(`/p/${encodeURIComponent(code || "")}`);
}
