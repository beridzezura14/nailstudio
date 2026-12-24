import { pageMetadata } from "@/lib/seo";
import AdminAuthGate from "./AdminAuthGate";
import { BookingAdmin } from "./BookingAdmin";

export const generateMetadata = () => pageMetadata("/admin");

export default function AdminPage() {
  return (
    <AdminAuthGate>
      <BookingAdmin />
    </AdminAuthGate>
  );
}
