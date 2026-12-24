import type messages from "./messages/ka.json";
import type { Locale } from "./lib/locale";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
