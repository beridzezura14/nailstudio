import Image from "next/image";
import logo from "@/public/logo/logo.png";
import icon from "@/public/logo/icon.png";

export default function StudioLogo({ compact = false }: { compact?: boolean }) {
  return (
    <Image
      src={compact ? icon : logo}
      alt="Nail Studio"
      unoptimized
      loading="eager"
      className={compact ? "size-9 shrink-0" : "h-auto w-36 max-w-full sm:w-44"}
    />
  );
}
