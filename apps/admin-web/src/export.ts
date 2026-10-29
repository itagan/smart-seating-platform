import type { Snapshot } from "./domain";
export type ExportMetadata = { type: string; name: string; zone: string };
/** Export only the frozen catalog and metadata captured when the user creates the export. */
export function createCsv(data: Snapshot, metadata: ExportMetadata) {
  const quote = (value: string) =>
    '"' +
    (/^\s*[=+@-]/.test(value) ? "'" + value : value).replace(/"/g, '""') +
    '"';
  const seats = new Map(data.seatCatalog.map((x) => [x.id, x]));
  const rows = [["人员编号", "姓名", "部门", "座位", "版本", "来源类型"]];
  for (const person of data.people) {
    const seat = seats.get(data.assignments[person.id]);
    if (metadata.zone !== "全场" && seat?.zone !== metadata.zone) continue;
    rows.push([
      person.id,
      person.name,
      person.department,
      seat?.code || "未排",
      metadata.name,
      metadata.type,
    ]);
  }
  return "\ufeff" + rows.map((r) => r.map(quote).join(",")).join("\r\n");
}
