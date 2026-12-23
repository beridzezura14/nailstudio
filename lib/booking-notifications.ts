interface SnapshotRow {
  id: string;
  status?: string | null;
  completed_at?: string | null;
  archived_at?: string | null;
  client_name: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  specialist_id?: string | null;
  service_id: string | null;
  booking_services: { service_id: string; sort_order: number }[];
}

function scheduled(row: SnapshotRow) {
  return row.status === "scheduled" && !row.completed_at && !row.archived_at;
}

function notice(row: SnapshotRow, kind: "created" | "cancelled") {
  const serviceIds = [...row.booking_services]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((link) => link.service_id);
  if (!serviceIds.length && row.service_id) serviceIds.push(row.service_id);
  return {
    key: `${kind}-${row.id}`,
    kind,
    customer: row.client_name.replace(/^\[OFFLINE\]\s*/i, ""),
    serviceIds,
    specialistId: row.specialist_id,
    date: row.booking_date,
    time: `${row.start_time.slice(0, 5)} – ${row.end_time.slice(0, 5)}`,
  };
}

export type BookingNotice = ReturnType<typeof notice>;

// Scope the baseline to one mounted admin session, before any calendar filters.
export function createBookingTracker() {
  let previous: Map<string, SnapshotRow> | undefined;
  return (rows: SnapshotRow[], total: number | null): BookingNotice[] => {
    const current = new Map(rows.map((row) => [row.id, row]));
    const changes: BookingNotice[] = [];
    // A capped response cannot establish that a missing ID was deleted.
    if (total !== rows.length || current.size !== rows.length) {
      previous = undefined;
      return changes;
    }
    if (previous) {
      for (const row of current.values()) {
        if (!previous.has(row.id) && scheduled(row)) changes.push(notice(row, "created"));
      }
      for (const row of previous.values()) {
        const next = current.get(row.id);
        if (scheduled(row) && (!next || next.status === "cancelled")) {
          changes.push(notice(row, "cancelled"));
        }
      }
    }
    previous = current;
    return changes;
  };
}
