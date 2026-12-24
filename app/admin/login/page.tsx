import { pageMetadata } from "@/lib/seo";
import LoginForm from "./LoginForm";

export const generateMetadata = () => pageMetadata("/admin/login");

export default function AdminLoginPage() {
  return <LoginForm />;
}
