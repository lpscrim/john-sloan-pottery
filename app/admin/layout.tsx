import type { Metadata } from "next";
import AdminAuthGate from "./AdminAuthGate";
import { AdminBackButton } from "./AdminBackButton";
import { getAdminUser } from "@/app/_lib/adminAuth";

export const metadata: Metadata = {
  title: "Admin",
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Pages are only sent to the browser once the server has checked the admin login cookie
  const isAdmin = Boolean(await getAdminUser());

  return (
  <div className="admin-area min-h-[82svh]">
    <AdminAuthGate serverAuthed={isAdmin}>{isAdmin ? children : null}</AdminAuthGate>
    <AdminBackButton />
  </div>
  )
}
