import { MessagesView } from "@/components/messages-view";
import { requireRole } from "@/lib/server";

export const metadata = { title: "Messages" };

export default async function Page() {
  await requireRole("messages");
  return <MessagesView />;
}
