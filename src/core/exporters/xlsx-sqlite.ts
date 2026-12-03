import type { ExportOptions } from "@/core/domain/ledger";
import type { ColumnarIndex } from "@/core/olap/columnar-engine";
import { iterateExportRows } from "./export-helpers";

export async function buildXlsxBytes(
  index: ColumnarIndex,
  options: ExportOptions,
): Promise<Uint8Array> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Scrobbles");

  const columns = [
    { header: "UTC Epoch", key: "uts", width: 14 },
    { header: "UTC ISO", key: "utc_iso", width: 24 },
    { header: "Local Time", key: "local_iso", width: 22 },
    { header: "Timezone", key: "timezone", width: 18 },
    { header: "Artist", key: "artist", width: 28 },
    { header: "Album", key: "album", width: 28 },
    { header: "Track", key: "track", width: 32 },
    { header: "Loved", key: "loved", width: 8 },
    { header: "Source", key: "source", width: 12 },
  ];
  if (options.includeCanonicalColumns) {
    columns.push(
      { header: "Canon Artist", key: "canon_artist", width: 24 },
      { header: "Canon Track", key: "canon_track", width: 24 },
      { header: "Edition", key: "edition", width: 20 },
    );
  }
  ws.columns = columns;
  ws.getRow(1).font = { bold: true };

  for (const r of iterateExportRows(index, options)) {
    ws.addRow(r);
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export async function buildSqliteBytes(
  index: ColumnarIndex,
  options: ExportOptions,
  wasmUrl = "/wasm/sql-wasm.wasm",
): Promise<Uint8Array> {
  const initSqlJs = (await import("sql.js")).default;
  const SQL = await initSqlJs({
    locateFile: (file: string) => (file.endsWith(".wasm") ? wasmUrl : file),
  });
  const db = new SQL.Database();

  db.run(`
    CREATE TABLE scrobbles (
      uts INTEGER NOT NULL,
      utc_iso TEXT NOT NULL,
      local_iso TEXT NOT NULL,
      timezone TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT NOT NULL,
      track TEXT NOT NULL,
      canon_artist TEXT NOT NULL,
      canon_album TEXT NOT NULL,
      canon_track TEXT NOT NULL,
      edition TEXT NOT NULL,
      loved INTEGER NOT NULL,
      source TEXT NOT NULL,
      ms_played INTEGER NOT NULL,
      is_untimestamped INTEGER NOT NULL,
      is_probable_duplicate INTEGER NOT NULL
    );
  `);

  db.run("BEGIN TRANSACTION;");
  const stmt = db.prepare(
    "INSERT INTO scrobbles VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );

  for (const r of iterateExportRows(index, options)) {
    stmt.run([
      r.uts,
      r.utc_iso,
      r.local_iso,
      r.timezone,
      r.artist,
      r.album,
      r.track,
      r.canon_artist,
      r.canon_album,
      r.canon_track,
      r.edition,
      r.loved ? 1 : 0,
      r.source,
      r.ms_played,
      r.is_untimestamped ? 1 : 0,
      r.is_probable_duplicate ? 1 : 0,
    ]);
  }
  stmt.free();
  db.run("CREATE INDEX idx_scrobbles_uts ON scrobbles(uts);");
  db.run("CREATE INDEX idx_scrobbles_canon_artist ON scrobbles(canon_artist);");
  db.run("COMMIT;");

  const bytes = db.export();
  db.close();
  return bytes;
}
