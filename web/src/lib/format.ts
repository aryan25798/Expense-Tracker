/**
 * Shared currency and date formatting utilities honoring synced UserPreferences.
 */

export type DateFormatOption = "DD MMM YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD";
export type NumberLocaleOption = "en-IN" | "en-US" | "en-GB";

export function currencySymbol(currency: string): string {
  try {
    const parts = new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}

export function formatMoney(
  amount: string | number | null | undefined,
  currency = "INR",
  locale: NumberLocaleOption = "en-IN",
  maximumFractionDigits = 2,
): string {
  if (amount === null || amount === undefined || amount === "") return "—";
  const num = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(num)) return `${amount} ${currency}`;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: maximumFractionDigits === 0 ? 0 : 2,
      maximumFractionDigits,
    }).format(num);
  } catch {
    return `${num.toFixed(2)} ${currency}`;
  }
}

export function formatDate(
  iso: string | null | undefined,
  format: DateFormatOption = "DD MMM YYYY",
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;

  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();

  if (format === "YYYY-MM-DD") return `${yyyy}-${mm}-${dd}`;
  if (format === "DD/MM/YYYY") return `${dd}/${mm}/${yyyy}`;

  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatRelativeDayGroup(
  iso: string,
  format: DateFormatOption = "DD MMM YYYY",
): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return formatDate(iso, format);
}
