export function PortalManagedBadge() {
  return (
    <span className="inline-block rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
      Managed in Operations portal
    </span>
  );
}

export function PortalDuplicateBadge() {
  return (
    <span
      className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800"
      title="Not counted in dashboard or collections totals"
    >
      Duplicate of a portal-managed client
    </span>
  );
}
