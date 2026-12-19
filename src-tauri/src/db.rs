use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, Result as SqlResult};
use uuid::Uuid;

use crate::models::{
    CreateHostInput, CreateTunnelInput, HostEntry, HostGroup, TunnelProfile,
};

const CURRENT_SCHEMA_VERSION: i32 = 1;

pub struct Database {
    conn: Mutex<Connection>,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
}

impl Database {
    pub fn init() -> Result<Self, String> {
        let base_dir = dirs::config_dir()
            .ok_or_else(|| "Could not determine user config directory".to_string())?;
        let data_dir = base_dir.join("KnitBox");
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Failed to create data directory {}: {e}", data_dir.display()))?;

        let db_path = data_dir.join("knitbox.db");
        let existed = db_path.exists();

        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite database: {e}"))?;

        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
            .map_err(|e| format!("Failed to configure SQLite pragmas: {e}"))?;

        let current_version: i32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .map_err(|e| format!("Failed to read schema version: {e}"))?;

        if existed && current_version < CURRENT_SCHEMA_VERSION {
            backup_database(&data_dir, &db_path, current_version)?;
        }

        if current_version < 1 {
            apply_v1_schema(&conn).map_err(|e| format!("Failed to apply schema v1: {e}"))?;
        }

        Ok(Self {
            conn: Mutex::new(conn),
            data_dir,
            db_path,
        })
    }

    pub fn list_groups(&self) -> Result<Vec<HostGroup>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, name, color, created_at FROM groups ORDER BY name ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(HostGroup {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut items = Vec::new();
        for item in rows {
            items.push(item.map_err(|e| e.to_string())?);
        }
        Ok(items)
    }

    pub fn create_group(&self, name: String, color: String) -> Result<HostGroup, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let group = HostGroup {
            id: Uuid::new_v4().to_string(),
            name: name.trim().to_string(),
            color,
            created_at: Utc::now().to_rfc3339(),
        };
        conn.execute(
            "INSERT INTO groups (id, name, color, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![group.id, group.name, group.color, group.created_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(group)
    }

    pub fn list_hosts(&self) -> Result<Vec<HostEntry>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, protocol, hostname, port, username, group_id, tags,
                        tunnel_id, notes, favorite, last_connected_at, created_at, updated_at
                 FROM hosts
                 ORDER BY favorite DESC, updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let tags_json: String = row.get(7)?;
                let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
                let fav_int: i64 = row.get(10)?;
                Ok(HostEntry {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    protocol: row.get(2)?,
                    hostname: row.get(3)?,
                    port: row.get(4)?,
                    username: row.get(5)?,
                    group_id: row.get(6)?,
                    tags,
                    tunnel_id: row.get(8)?,
                    notes: row.get(9)?,
                    favorite: fav_int != 0,
                    last_connected_at: row.get(11)?,
                    created_at: row.get(12)?,
                    updated_at: row.get(13)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut items = Vec::new();
        for item in rows {
            items.push(item.map_err(|e| e.to_string())?);
        }
        Ok(items)
    }

    pub fn create_host(&self, input: CreateHostInput) -> Result<HostEntry, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let entry = HostEntry {
            id: Uuid::new_v4().to_string(),
            name: input.name.trim().to_string(),
            protocol: input.protocol.to_lowercase(),
            hostname: input.hostname.trim().to_string(),
            port: input.port,
            username: input.username.trim().to_string(),
            group_id: input.group_id,
            tags: input.tags,
            tunnel_id: input.tunnel_id,
            notes: input.notes,
            favorite: input.favorite,
            last_connected_at: None,
            created_at: now.clone(),
            updated_at: now,
        };
        let tags_json = serde_json::to_string(&entry.tags).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT INTO hosts (
                id, name, protocol, hostname, port, username, group_id, tags,
                tunnel_id, notes, favorite, last_connected_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                entry.id,
                entry.name,
                entry.protocol,
                entry.hostname,
                entry.port,
                entry.username,
                entry.group_id,
                tags_json,
                entry.tunnel_id,
                entry.notes,
                if entry.favorite { 1 } else { 0 },
                entry.last_connected_at,
                entry.created_at,
                entry.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(entry)
    }

    pub fn update_host(&self, id: String, input: CreateHostInput) -> Result<HostEntry, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let tags_json = serde_json::to_string(&input.tags).unwrap_or_else(|_| "[]".to_string());
        let affected = conn
            .execute(
                "UPDATE hosts
                 SET name = ?1, protocol = ?2, hostname = ?3, port = ?4, username = ?5,
                     group_id = ?6, tags = ?7, tunnel_id = ?8, notes = ?9, favorite = ?10, updated_at = ?11
                 WHERE id = ?12",
                params![
                    input.name.trim(),
                    input.protocol.to_lowercase(),
                    input.hostname.trim(),
                    input.port,
                    input.username.trim(),
                    input.group_id,
                    tags_json,
                    input.tunnel_id,
                    input.notes,
                    if input.favorite { 1 } else { 0 },
                    now,
                    id,
                ],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("Host not found".to_string());
        }
        drop(conn);
        self.list_hosts()?
            .into_iter()
            .find(|h| h.id == id)
            .ok_or_else(|| "Host not found after update".to_string())
    }

    pub fn delete_host(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM hosts WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_tunnels(&self) -> Result<Vec<TunnelProfile>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, mode, hostname, local_port, auto_start, notes, created_at
                 FROM tunnels ORDER BY name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let auto_int: i64 = row.get(5)?;
                Ok(TunnelProfile {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    mode: row.get(2)?,
                    hostname: row.get(3)?,
                    local_port: row.get(4)?,
                    auto_start: auto_int != 0,
                    notes: row.get(6)?,
                    created_at: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut items = Vec::new();
        for item in rows {
            items.push(item.map_err(|e| e.to_string())?);
        }
        Ok(items)
    }

    pub fn create_tunnel(&self, input: CreateTunnelInput) -> Result<TunnelProfile, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tunnel = TunnelProfile {
            id: Uuid::new_v4().to_string(),
            name: input.name.trim().to_string(),
            mode: input.mode.to_lowercase(),
            hostname: input.hostname.trim().to_string(),
            local_port: input.local_port,
            auto_start: input.auto_start,
            notes: input.notes,
            created_at: Utc::now().to_rfc3339(),
        };
        conn.execute(
            "INSERT INTO tunnels (id, name, mode, hostname, local_port, auto_start, notes, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                tunnel.id,
                tunnel.name,
                tunnel.mode,
                tunnel.hostname,
                tunnel.local_port,
                if tunnel.auto_start { 1 } else { 0 },
                tunnel.notes,
                tunnel.created_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(tunnel)
    }

    pub fn delete_tunnel(&self, id: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM tunnels WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<HashMap<String, String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT key, value FROM settings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        for row in rows {
            let (k, v) = row.map_err(|e| e.to_string())?;
            map.insert(k, v);
        }
        Ok(map)
    }

    pub fn set_setting(&self, key: String, value: String) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn backup_database(data_dir: &Path, db_path: &Path, old_version: i32) -> Result<(), String> {
    let backup_dir = data_dir.join("backups");
    fs::create_dir_all(&backup_dir).map_err(|e| format!("Failed to create backups dir: {e}"))?;
    let stamp = Utc::now().format("%Y%m%dT%H%M%SZ");
    let backup_path = backup_dir.join(format!("knitbox-v{old_version}-{stamp}.db"));
    fs::copy(db_path, &backup_path)
        .map_err(|e| format!("Failed to back up database before migration: {e}"))?;
    Ok(())
}

fn apply_v1_schema(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        BEGIN;
        CREATE TABLE IF NOT EXISTS groups (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#6c7aff',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tunnels (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            mode TEXT NOT NULL,
            hostname TEXT NOT NULL,
            local_port INTEGER NOT NULL,
            auto_start INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hosts (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            protocol TEXT NOT NULL,
            hostname TEXT NOT NULL,
            port INTEGER NOT NULL,
            username TEXT NOT NULL DEFAULT '',
            group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
            tags TEXT NOT NULL DEFAULT '[]',
            tunnel_id TEXT REFERENCES tunnels(id) ON DELETE SET NULL,
            notes TEXT NOT NULL DEFAULT '',
            favorite INTEGER NOT NULL DEFAULT 0,
            last_connected_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        PRAGMA user_version = 1;
        COMMIT;
        ",
    )
}
