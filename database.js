const Database = require('better-sqlite3');
const path = require('path');
const fs   = require('fs');

// DB lives alongside the server file
const DB_PATH = path.join(__dirname, 'rides.db');
const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');

// ── Schema ────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS rides (
    id            INTEGER  PRIMARY KEY AUTOINCREMENT,
    rider_id      TEXT     NOT NULL,
    timestamp     TEXT     NOT NULL,
    device_model  TEXT,
    os            TEXT,
    sample_count  INTEGER  DEFAULT 0,
    window_count  INTEGER  DEFAULT 0,
    ride_duration INTEGER  DEFAULT 0,
    label_counts  TEXT,
    csv_filename  TEXT     NOT NULL,
    uploaded_at   TEXT     DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_rider_id ON rides(rider_id);
  CREATE INDEX IF NOT EXISTS idx_uploaded ON rides(uploaded_at);
`);

// ── Queries ───────────────────────────────────────────────

const stmtInsert = db.prepare(`
  INSERT INTO rides
    (rider_id, timestamp, device_model, os, sample_count,
     window_count, ride_duration, label_counts, csv_filename)
  VALUES
    (@rider_id, @timestamp, @device_model, @os, @sample_count,
     @window_count, @ride_duration, @label_counts, @csv_filename)
`);

function insertRide(data) {
  const result = stmtInsert.run(data);
  return result.lastInsertRowid;
}

const stmtAll = db.prepare(`
  SELECT * FROM rides ORDER BY uploaded_at DESC
`);

function getAllRides() {
  return stmtAll.all();
}

const stmtById = db.prepare(`
  SELECT * FROM rides WHERE id = ?
`);

function getRideById(id) {
  return stmtById.get(id);
}

const stmtStats = db.prepare(`
  SELECT
    COUNT(*)            AS total_rides,
    SUM(sample_count)   AS total_samples,
    SUM(ride_duration)  AS total_duration_ms,
    COUNT(DISTINCT rider_id) AS unique_riders
  FROM rides
`);

const stmtLabelRows = db.prepare(`
  SELECT label_counts FROM rides WHERE label_counts IS NOT NULL
`);

function getStats() {
  const base   = stmtStats.get();
  const rows   = stmtLabelRows.all();

  // Aggregate label counts across all rides
  const labelTotals = {};
  rows.forEach(row => {
    try {
      const counts = JSON.parse(row.label_counts);
      Object.entries(counts).forEach(([label, count]) => {
        labelTotals[label] = (labelTotals[label] || 0) + count;
      });
    } catch(e) {}
  });

  return { ...base, label_totals: labelTotals };
}

const stmtPaginated = db.prepare(`
  SELECT * FROM rides ORDER BY uploaded_at DESC LIMIT ? OFFSET ?
`);

function getRidesPaginated(limit = 50, offset = 0) {
  return stmtPaginated.all(limit, offset);
}

module.exports = { insertRide, getAllRides, getRideById, getStats, getRidesPaginated };
