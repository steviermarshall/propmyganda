/** Where "back to your booking" goes: the booked page of the order this browser booked, if any. */
export function bookingHref(): string | null {
  try {
    const s = JSON.parse(localStorage.getItem("pmg-start") ?? "null") as { orderId?: string; token?: string } | null;
    return s?.orderId && s?.token ? `/start/done?order=${s.orderId}&token=${s.token}` : null;
  } catch { return null; }
}
