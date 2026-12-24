import type { useTranslations } from "next-intl";
export function getBookingErrorMessage(t: ReturnType<typeof useTranslations>, { code, message }: { code: string; message: string }) {
  if (code === "23P01") {
    return t("bookingConflict");
  }

  if (code === "22023") {
    return t("invalidBooking");
  }

  if (message.includes("specialist is unavailable on this date")) {
    return t("specialistUnavailableChooseDate");
  }

  if (message.includes("specialist is not working on this weekday")) {
    return t("specialistOffChooseDate");
  }

  return t("requestFailed");
}
