export function getBookingErrorMessage({ code, message }: { code: string; message: string }) {
  if (code === "23P01") {
    return "არჩეული დრო უკვე დაიჯავშნა. გთხოვთ, აირჩიოთ სხვა დრო.";
  }

  if (code === "22023") {
    return "გადაამოწმეთ არჩეული სერვისები, სპეციალისტი და დრო.";
  }

  if (message.includes("specialist is unavailable on this date")) {
    return "სპეციალისტი ამ თარიღზე ხელმისაწვდომი არ არის. აირჩიე სხვა დღე.";
  }

  if (message.includes("specialist is not working on this weekday")) {
    return "სპეციალისტი კვირის ამ დღეს არ მუშაობს. აირჩიე სხვა დღე.";
  }

  return `შეცდომა: ${message}`;
}
